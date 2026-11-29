//! Independent offline E22 checkpoint verifier. No signing or network in production.
use ed25519_dalek::{Signature, VerifyingKey, pkcs8::DecodePublicKey};
use serde::{
    Deserialize, Deserializer,
    de::{self, MapAccess, SeqAccess, Visitor},
};
use serde_json::{Map, Number, Value, json};
use sha2::{Digest, Sha256};
use std::{
    fmt,
    fs::File,
    io::{BufRead, Read},
    path::Path,
};
use uuid::Uuid;

pub const DOMAIN: &[u8] = b"finance.audit.checkpoint/v1\0";
pub const MAX_LINE: usize = 16_384;
pub type Checked<T> = Result<T, String>;
pub type Head = (u64, [u8; 32]);

// serde_json::Value normally accepts duplicate keys. Custody documents must not.
struct Strict(Value);
impl<'de> Deserialize<'de> for Strict {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct V;
        impl<'de> Visitor<'de> for V {
            type Value = Strict;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("strict JSON")
            }
            fn visit_bool<E: de::Error>(self, v: bool) -> Result<Strict, E> {
                Ok(Strict(Value::Bool(v)))
            }
            fn visit_i64<E: de::Error>(self, v: i64) -> Result<Strict, E> {
                Ok(Strict(Value::Number(v.into())))
            }
            fn visit_u64<E: de::Error>(self, v: u64) -> Result<Strict, E> {
                Ok(Strict(Value::Number(v.into())))
            }
            fn visit_f64<E: de::Error>(self, v: f64) -> Result<Strict, E> {
                Number::from_f64(v)
                    .map(|n| Strict(Value::Number(n)))
                    .ok_or_else(|| E::custom("invalid number"))
            }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<Strict, E> {
                Ok(Strict(Value::String(v.into())))
            }
            fn visit_string<E: de::Error>(self, v: String) -> Result<Strict, E> {
                Ok(Strict(Value::String(v)))
            }
            fn visit_unit<E: de::Error>(self) -> Result<Strict, E> {
                Ok(Strict(Value::Null))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<Strict, A::Error> {
                let mut out = Vec::new();
                while let Some(v) = a.next_element::<Strict>()? {
                    out.push(v.0);
                }
                Ok(Strict(Value::Array(out)))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<Strict, A::Error> {
                let mut out = Map::new();
                while let Some(k) = a.next_key::<String>()? {
                    if out.contains_key(&k) {
                        return Err(de::Error::custom("duplicate JSON key"));
                    }
                    out.insert(k, a.next_value::<Strict>()?.0);
                }
                Ok(Strict(Value::Object(out)))
            }
        }
        d.deserialize_any(V)
    }
}
pub fn parse(raw: &[u8]) -> Checked<Value> {
    serde_json::from_slice::<Strict>(raw)
        .map(|s| s.0)
        .map_err(|_| "invalid or duplicate JSON key".into())
}
pub fn read_bounded(path: &Path, cap: usize) -> Checked<Vec<u8>> {
    let mut raw = Vec::new();
    File::open(path)
        .map_err(|_| "input open failed")?
        .take(cap as u64 + 1)
        .read_to_end(&mut raw)
        .map_err(|_| "input read failed")?;
    if raw.len() > cap {
        return Err("input exceeds bound".into());
    }
    Ok(raw)
}
pub fn hex(raw: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(raw.len() * 2);
    for &byte in raw {
        out.push(char::from(HEX[usize::from(byte >> 4)]));
        out.push(char::from(HEX[usize::from(byte & 15)]));
    }
    out
}
pub fn digest(v: &Value) -> Checked<[u8; 32]> {
    let s = v.as_str().ok_or("invalid digest")?;
    if s.len() != 64
        || !s
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return Err("invalid digest".into());
    }
    let mut out = [0; 32];
    for (i, b) in out.iter_mut().enumerate() {
        *b = u8::from_str_radix(&s[2 * i..2 * i + 2], 16).map_err(|_| "invalid digest")?;
    }
    Ok(out)
}
pub fn identifier(v: &Value) -> Checked<[u8; 16]> {
    let s = v.as_str().ok_or("invalid UUID")?;
    let u = Uuid::parse_str(s).map_err(|_| "invalid UUID")?;
    if u.is_nil() || u.to_string() != s {
        return Err("noncanonical UUID".into());
    }
    Ok(*u.as_bytes())
}
pub fn number(v: &Value, min: u64) -> Checked<u64> {
    v.as_u64()
        .filter(|&n| n >= min && n <= i64::MAX as u64)
        .ok_or_else(|| "invalid integer".into())
}
fn keys(v: &Value, expected: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.len() == expected.len() && expected.iter().all(|k| m.contains_key(*k)))
}
pub fn checkpoint(
    raw: &[u8],
    sig: &[u8],
    key: &[u8],
    pin: [u8; 32],
    tenant: [u8; 16],
) -> Checked<Head> {
    if raw.len() > 4096 || key.len() > 4096 {
        return Err("input exceeds bound".into());
    }
    if sig.len() != 64 {
        return Err("invalid signature size".into());
    }
    let fingerprint: [u8; 32] = Sha256::digest(key).into();
    if fingerprint != pin {
        return Err("independent public key fingerprint mismatch".into());
    }
    let o = parse(raw)?;
    if !keys(&o, &["schema", "tenant", "sequence", "digest"])
        || o["schema"] != "finance.audit.checkpoint.v1"
    {
        return Err("checkpoint schema".into());
    }
    if identifier(&o["tenant"])? != tenant {
        return Err("checkpoint tenant mismatch".into());
    }
    let head = (number(&o["sequence"], 1)?, digest(&o["digest"])?);
    let pem = std::str::from_utf8(key).map_err(|_| "invalid public key")?;
    let public =
        VerifyingKey::from_public_key_pem(pem).map_err(|_| "invalid Ed25519 public key")?;
    let mut msg = DOMAIN.to_vec();
    msg.extend_from_slice(raw);
    public
        .verify_strict(
            &msg,
            &Signature::from_slice(sig).map_err(|_| "invalid signature")?,
        )
        .map_err(|_| "independent checkpoint signature invalid")?;
    Ok(head)
}
pub fn verify_events<R: BufRead>(
    mut stream: R,
    tenant: [u8; 16],
    start: Head,
    end: Head,
) -> Checked<u64> {
    let (mut seq, mut prev) = start;
    if end.0 < seq {
        return Err("checkpoint rollback".into());
    }
    loop {
        let mut raw = Vec::new();
        let count = stream
            .by_ref()
            .take(MAX_LINE as u64 + 1)
            .read_until(b'\n', &mut raw)
            .map_err(|_| "event read failed")?;
        if count == 0 {
            break;
        }
        if count > MAX_LINE {
            return Err("event exceeds bound".into());
        }
        let e = parse(&raw)?;
        if !keys(
            &e,
            &[
                "tenant",
                "company",
                "id",
                "actor",
                "command",
                "correlation",
                "resource",
                "sequence",
                "unix_micros",
                "action",
                "previous",
                "digest",
            ],
        ) {
            return Err("event schema".into());
        }
        if identifier(&e["tenant"])? != tenant {
            return Err("wrong tenant".into());
        }
        if number(&e["sequence"], 1)? != seq + 1 || seq >= end.0 {
            return Err("sequence gap or overrun".into());
        }
        if digest(&e["previous"])? != prev {
            return Err("previous digest mismatch".into());
        }
        let action = e["action"].as_str().ok_or("action")?;
        if action.is_empty()
            || action.len() > 128
            || !action
                .bytes()
                .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b == b'_')
        {
            return Err("action".into());
        }
        let mut body = b"finance.audit/v1".to_vec();
        body.extend_from_slice(&prev);
        for k in [
            "tenant",
            "company",
            "id",
            "actor",
            "command",
            "correlation",
            "resource",
        ] {
            body.extend_from_slice(&identifier(&e[k])?);
        }
        body.extend_from_slice(&number(&e["sequence"], 1)?.to_be_bytes());
        body.extend_from_slice(&number(&e["unix_micros"], 0)?.to_be_bytes());
        body.extend_from_slice(action.as_bytes());
        let calculated: [u8; 32] = Sha256::digest(&body).into();
        if digest(&e["digest"])? != calculated {
            return Err("event digest mismatch".into());
        }
        seq += 1;
        prev = calculated;
    }
    if (seq, prev) != end {
        return Err("truncated or rewritten chain".into());
    }
    Ok(seq)
}
pub fn cli(args: impl Iterator<Item = String>) -> Checked<()> {
    let mut args = args;
    let mut opts = std::collections::BTreeMap::new();
    while let Some(k) = args.next() {
        if ![
            "--tenant",
            "--key-sha256",
            "--public-key",
            "--end",
            "--end-signature",
            "--events",
            "--minimum-through",
            "--start",
            "--start-signature",
        ]
        .contains(&k.as_str())
            || opts.contains_key(&k)
        {
            return Err("unknown or duplicate argument".into());
        }
        opts.insert(k, args.next().ok_or("missing argument value")?);
    }
    let get = |k: &str| {
        opts.get(k)
            .map(String::as_str)
            .ok_or_else(|| format!("required {k}"))
    };
    let tenant = identifier(&json!(get("--tenant")?))?;
    let pin = digest(&json!(get("--key-sha256")?))?;
    let key = read_bounded(Path::new(get("--public-key")?), 4096)?;
    let load = |p: &str, s: &str| -> Checked<Head> {
        checkpoint(
            &read_bounded(Path::new(get(p)?), 4096)?,
            &read_bounded(Path::new(get(s)?), 64)?,
            &key,
            pin,
            tenant,
        )
    };
    if opts.contains_key("--start") != opts.contains_key("--start-signature") {
        return Err("start and signature required together".into());
    }
    let start = if opts.contains_key("--start") {
        load("--start", "--start-signature")?
    } else {
        (0, [0; 32])
    };
    let end = load("--end", "--end-signature")?;
    let min = get("--minimum-through")?
        .parse::<u64>()
        .map_err(|_| "invalid integer")?;
    if min == 0 || min > i64::MAX as u64 || end.0 < min {
        return Err("checkpoint older than independently required sequence".into());
    }
    let events =
        std::io::BufReader::new(File::open(get("--events")?).map_err(|_| "events open failed")?);
    let seq = verify_events(events, tenant, start, end)?;
    println!(
        "{}",
        json!({"status":"VERIFIED","tenant":get("--tenant")?,"from":start.0,"through":seq})
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey, pkcs8::EncodePublicKey};
    fn fixture() -> (Value, Head, [u8; 16]) {
        let ids: Vec<_> = (1..=7).map(Uuid::from_u128).collect();
        let mut e =
            json!({"sequence":1,"unix_micros":123,"action":"AUDIT_READ","previous":hex(&[0;32])});
        let mut body = b"finance.audit/v1".to_vec();
        body.extend_from_slice(&[0; 32]);
        for (k, u) in [
            "tenant",
            "company",
            "id",
            "actor",
            "command",
            "correlation",
            "resource",
        ]
        .into_iter()
        .zip(&ids)
        {
            e[k] = json!(u.to_string());
            body.extend_from_slice(u.as_bytes());
        }
        body.extend_from_slice(&1u64.to_be_bytes());
        body.extend_from_slice(&123u64.to_be_bytes());
        body.extend_from_slice(b"AUDIT_READ");
        let hash: [u8; 32] = Sha256::digest(&body).into();
        e["digest"] = json!(hex(&hash));
        (e, (1, hash), *ids[0].as_bytes())
    }
    fn verify(e: &Value, start: Head, end: Head, tenant: [u8; 16]) -> Checked<u64> {
        verify_events(
            std::io::Cursor::new(serde_json::to_vec(e).unwrap()),
            tenant,
            start,
            end,
        )
    }
    #[test]
    fn independent_signature_chain_pin_tamper_truncation() {
        let (e, end, tenant) = fixture();
        let mut seed = [0; 32];
        getrandom::getrandom(&mut seed).unwrap();
        let signer = SigningKey::from_bytes(&seed);
        let key = signer
            .verifying_key()
            .to_public_key_pem(Default::default())
            .unwrap();
        let pin = Sha256::digest(key.as_bytes()).into();
        let raw=serde_json::to_vec(&json!({"schema":"finance.audit.checkpoint.v1","tenant":Uuid::from_bytes(tenant).to_string(),"sequence":1,"digest":hex(&end.1)})).unwrap();
        let mut msg = DOMAIN.to_vec();
        msg.extend_from_slice(&raw);
        let sig = signer.sign(&msg).to_bytes();
        assert_eq!(
            checkpoint(&raw, &sig, key.as_bytes(), pin, tenant).unwrap(),
            end
        );
        assert_eq!(verify(&e, (0, [0; 32]), end, tenant).unwrap(), 1);
        assert!(checkpoint(&raw, &sig, key.as_bytes(), [0; 32], tenant).is_err());
        let mut corrupted = raw.clone();
        corrupted.push(b' ');
        assert!(checkpoint(&corrupted, &sig, key.as_bytes(), pin, tenant).is_err());
        assert!(verify_events(std::io::Cursor::new(b""), tenant, (0, [0; 32]), end).is_err());
        let mut bad = e.clone();
        bad["action"] = json!("AUDIT_EXPORTED");
        assert!(verify(&bad, (0, [0; 32]), end, tenant).is_err());
    }
    #[test]
    fn strict_schema_numbers_identifiers_and_line_bounds() {
        assert!(parse(br#"{"x":1,"x":2}"#).is_err());
        assert!(parse(br#"{"x":{"a":1,"a":2}}"#).is_err());
        assert!(parse(b"NaN").is_err());
        for n in [json!(true), json!(1.0), json!(-1), json!(u64::MAX)] {
            assert!(number(&n, 0).is_err());
        }
        for u in [
            "00000000-0000-0000-0000-000000000000",
            "00000000000000000000000000000001",
            "00000000-0000-0000-0000-00000000000A",
        ] {
            assert!(identifier(&json!(u)).is_err());
        }
        let (e, end, t) = fixture();
        for (k, v) in [
            ("sequence", json!(2)),
            ("previous", json!(hex(&[1; 32]))),
            ("tenant", json!(Uuid::from_u128(99).to_string())),
            ("action", json!("audit_read")),
            ("unix_micros", json!(true)),
        ] {
            let mut b = e.clone();
            b[k] = v;
            assert!(verify(&b, (0, [0; 32]), end, t).is_err(), "{k}");
        }
        assert!(
            verify_events(
                std::io::Cursor::new(vec![b' '; MAX_LINE + 1]),
                t,
                (0, [0; 32]),
                end
            )
            .is_err()
        );
        assert!(verify_events(std::io::Cursor::new(b""), t, end, (0, [0; 32])).is_err());
        let mut duplicate = serde_json::to_vec(&e).unwrap();
        duplicate.push(b'\n');
        duplicate.extend_from_slice(&serde_json::to_vec(&e).unwrap());
        assert!(verify_events(std::io::Cursor::new(duplicate), t, (0, [0; 32]), end).is_err());
    }
}
