//! Bounded admission for immutable Word 97–2003 originals.
//! No Office execution or extraction. Reject nested storage, macro/object
//! containers and encrypted files; quarantine and ClamAV remain mandatory.
use std::collections::{HashMap, HashSet};

const MAGIC: [u8; 8] = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const END: u32 = 0xffff_fffe;
const FREE: u32 = 0xffff_ffff;
const FAT: u32 = 0xffff_fffd;
const DIF: u32 = 0xffff_fffc;
const MAX: usize = 25 * 1024 * 1024;
const DIR_MAX: usize = 4096 * 128;

fn u16_at(b: &[u8], i: usize) -> Option<u16> {
    Some(u16::from_le_bytes(
        b.get(i..i.checked_add(2)?)?.try_into().ok()?,
    ))
}
fn u32_at(b: &[u8], i: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        b.get(i..i.checked_add(4)?)?.try_into().ok()?,
    ))
}

struct Container<'a> {
    bytes: &'a [u8],
    sector: usize,
    total: usize,
    fat: Vec<u32>,
    used: HashSet<u32>,
}
impl<'a> Container<'a> {
    fn sector(&self, id: u32) -> Option<&'a [u8]> {
        if id as usize >= self.total {
            return None;
        }
        let offset = (id as usize + 1).checked_mul(self.sector)?;
        self.bytes.get(offset..offset.checked_add(self.sector)?)
    }
    fn open(bytes: &'a [u8]) -> Option<Self> {
        if bytes.len() < 1536 || bytes.len() > MAX || !bytes.starts_with(&MAGIC) {
            return None;
        }
        let major = u16_at(bytes, 26)?;
        let shift = u16_at(bytes, 30)?;
        if !matches!((major, shift), (3, 9) | (4, 12))
            || u16_at(bytes, 28)? != 0xfffe
            || u16_at(bytes, 32)? != 6
            || u32_at(bytes, 56)? != 4096
        {
            return None;
        }
        let sector = 1usize << shift;
        if bytes.len() % sector != 0 || bytes.len() / sector < 3 {
            return None;
        }
        let total = bytes.len() / sector - 1;
        let count = u32_at(bytes, 44)? as usize;
        let dif_count = u32_at(bytes, 72)? as usize;
        if count == 0 || count > total.div_ceil(sector / 4) || dif_count > total {
            return None;
        }
        let mut c = Self {
            bytes,
            sector,
            total,
            fat: Vec::new(),
            used: HashSet::new(),
        };
        let mut fat_ids = Vec::new();
        let mut dif_ids = Vec::new();
        for i in 0..109 {
            let id = u32_at(bytes, 76 + i * 4)?;
            if id != FREE {
                c.sector(id)?;
                if !c.used.insert(id) || fat_ids.len() >= count {
                    return None;
                }
                fat_ids.push(id);
            }
        }
        let mut id = u32_at(bytes, 68)?;
        for _ in 0..dif_count {
            let d = c.sector(id)?;
            if !c.used.insert(id) {
                return None;
            }
            dif_ids.push(id);
            for i in 0..sector / 4 - 1 {
                let f = u32_at(d, i * 4)?;
                if f != FREE {
                    c.sector(f)?;
                    if !c.used.insert(f) || fat_ids.len() >= count {
                        return None;
                    }
                    fat_ids.push(f);
                }
            }
            id = u32_at(d, sector - 4)?;
        }
        if fat_ids.len() != count || (dif_count > 0 && id != END) {
            return None;
        }
        for f in &fat_ids {
            let data = c.sector(*f)?;
            for i in 0..sector / 4 {
                c.fat.push(u32_at(data, i * 4)?);
            }
        }
        if c.fat.len() < total
            || fat_ids.iter().any(|id| c.fat[*id as usize] != FAT)
            || dif_ids.iter().any(|id| c.fat[*id as usize] != DIF)
        {
            return None;
        }
        Some(c)
    }
    fn read_chain(&mut self, mut id: u32, size: Option<usize>, limit: usize) -> Option<Vec<u8>> {
        if size.is_some_and(|n| n > limit) {
            return None;
        }
        if size == Some(0) {
            return matches!(id, END | FREE).then(Vec::new);
        }
        let mut bytes = Vec::new();
        let max_count = size.unwrap_or(limit).div_ceil(self.sector);
        let mut count = 0;
        while id != END {
            if count >= max_count || !self.used.insert(id) {
                return None;
            }
            let data = self.sector(id)?;
            let remaining = size.map_or(self.sector, |n| n.saturating_sub(bytes.len()));
            bytes.extend_from_slice(&data[..remaining.min(self.sector)]);
            id = *self.fat.get(id as usize)?;
            count += 1;
        }
        if bytes.len() > limit || size.is_some_and(|n| n != bytes.len()) {
            return None;
        }
        Some(bytes)
    }
}

struct Entry {
    name: String,
    kind: u8,
    left: u32,
    right: u32,
    child: u32,
    start: u32,
    size: usize,
}
fn entries(dir: &[u8]) -> Option<Vec<Entry>> {
    if dir.is_empty() || dir.len() % 128 != 0 {
        return None;
    }
    let mut out = Vec::new();
    for raw in dir.chunks_exact(128) {
        let kind = raw[66];
        if kind == 0 {
            out.push(Entry {
                name: String::new(),
                kind,
                left: FREE,
                right: FREE,
                child: FREE,
                start: END,
                size: 0,
            });
            continue;
        }
        // Storage objects can contain VBA projects and embedded executable content.
        if !matches!(kind, 2 | 5) {
            return None;
        }
        let len = u16_at(raw, 64)? as usize;
        if !(2..=64).contains(&len) || len % 2 != 0 || u16_at(raw, len - 2)? != 0 {
            return None;
        }
        let name = String::from_utf16(
            &raw[..len - 2]
                .chunks_exact(2)
                .map(|b| u16::from_le_bytes([b[0], b[1]]))
                .collect::<Vec<_>>(),
        )
        .ok()?;
        let size = u32_at(raw, 120)? as usize;
        if size > MAX || u32_at(raw, 124)? != 0 || name.contains('\0') {
            return None;
        }
        out.push(Entry {
            name,
            kind,
            left: u32_at(raw, 68)?,
            right: u32_at(raw, 72)?,
            child: u32_at(raw, 76)?,
            start: u32_at(raw, 116)?,
            size,
        });
    }
    Some(out)
}
fn read_mini(e: &Entry, root: &[u8], fat: &[u8], used: &mut HashSet<u32>) -> Option<Vec<u8>> {
    if e.size == 0 {
        return matches!(e.start, END | FREE).then(Vec::new);
    }
    let mut out = Vec::with_capacity(e.size);
    let mut id = e.start;
    while out.len() < e.size {
        if !used.insert(id) {
            return None;
        }
        let offset = (id as usize).checked_mul(64)?;
        let sector = root.get(offset..offset.checked_add(64)?)?;
        let count = (e.size - out.len()).min(64);
        out.extend_from_slice(&sector[..count]);
        id = u32_at(fat, (id as usize).checked_mul(4)?)?;
    }
    (id == END).then_some(out)
}
fn validate(bytes: &[u8]) -> Option<()> {
    let mut c = Container::open(bytes)?;
    let dir_size = if c.sector == 4096 {
        Some((u32_at(bytes, 40)? as usize).checked_mul(c.sector)?)
    } else {
        None
    };
    let dir = c.read_chain(u32_at(bytes, 48)?, dir_size, DIR_MAX)?;
    let entries = entries(&dir)?;
    let root = entries.first()?;
    if root.kind != 5 || root.name != "Root Entry" || root.left != FREE || root.right != FREE {
        return None;
    }
    let mut seen = HashSet::new();
    let mut stack = vec![root.child];
    let mut names = HashSet::new();
    let mut stream_entries = Vec::new();
    while let Some(id) = stack.pop() {
        if id == FREE {
            continue;
        }
        if id == 0 || !seen.insert(id) {
            return None;
        }
        let e = entries.get(id as usize)?;
        if e.kind != 2 || e.child != FREE {
            return None;
        }
        let name = e.name.to_ascii_lowercase();
        // Strict passive Word subset, not arbitrary OLE containers.
        if !matches!(
            name.as_str(),
            "worddocument"
                | "0table"
                | "1table"
                | "data"
                | "\u{1}compobj"
                | "\u{1}ole"
                | "\u{5}summaryinformation"
                | "\u{5}documentsummaryinformation"
        ) || !names.insert(name.clone())
        {
            return None;
        }
        stream_entries.push((name, e));
        stack.extend([e.left, e.right]);
    }
    if seen.len() != entries.iter().skip(1).filter(|e| e.kind != 0).count() {
        return None;
    }
    let mini_size = (u32_at(bytes, 64)? as usize).checked_mul(c.sector)?;
    let mini = c.read_chain(u32_at(bytes, 60)?, Some(mini_size), MAX)?;
    let root_data = c.read_chain(root.start, Some(root.size), MAX)?;
    let mut used_mini = HashSet::new();
    let mut streams = HashMap::new();
    for (name, e) in stream_entries {
        let data = if e.size >= 4096 {
            c.read_chain(e.start, Some(e.size), MAX)?
        } else {
            read_mini(e, &root_data, &mini, &mut used_mini)?
        };
        streams.insert(name, data);
    }
    let word = streams.get("worddocument")?;
    if word.len() < 154
        || u16_at(word, 0)? != 0xa5ec
        || !matches!(u16_at(word, 2)?, 0xc1 | 0xd9 | 0x101 | 0x10c | 0x112)
    {
        return None;
    }
    let flags = u16_at(word, 10)?;
    if flags & 0x8100 != 0 {
        return None;
    }
    let table = streams.get(if flags & 0x0200 != 0 {
        "1table"
    } else {
        "0table"
    })?;
    let lw = 34 + usize::from(u16_at(word, 32)?) * 2;
    let lw_count = usize::from(u16_at(word, lw)?);
    let fc_count = lw + 2 + lw_count * 4;
    let fc_start = fc_count + 2;
    let n = usize::from(u16_at(word, fc_count)?);
    if lw != 62 || lw_count < 22 || n < 93 || fc_start + n * 8 > word.len() {
        return None;
    }
    let cb_mac = u32_at(word, lw + 2)? as usize;
    if cb_mac > word.len() || cb_mac < fc_start + n * 8 {
        return None;
    }
    let clx = u32_at(word, fc_start + 33 * 8)? as usize;
    let len = u32_at(word, fc_start + 33 * 8 + 4)? as usize;
    let end = clx.checked_add(len)?;
    if len < 9 || end > table.len() {
        return None;
    }
    let mut at = clx;
    while at < end && table[at] == 1 {
        at = at.checked_add(3 + usize::from(u16_at(table, at + 1)?))?;
    }
    if at.checked_add(5)? > end || table[at] != 2 {
        return None;
    }
    let plc_size = u32_at(table, at + 1)? as usize;
    let plc = at + 5;
    if plc_size < 16 || (plc_size - 4) % 12 != 0 || plc.checked_add(plc_size)? != end {
        return None;
    }
    let pieces = (plc_size - 4) / 12;
    let pcd = plc + 4 * (pieces + 1);
    if pieces > 100_000 || u32_at(table, plc)? != 0 {
        return None;
    }
    for i in 0..pieces {
        let begin = u32_at(table, plc + 4 * i)? as usize;
        let end = u32_at(table, plc + 4 * (i + 1))? as usize;
        let fc = u32_at(table, pcd + 8 * i + 2)?;
        if end <= begin || end > i32::MAX as usize || fc & 0x8000_0000 != 0 {
            return None;
        }
        let compressed = fc & 0x4000_0000 != 0;
        let raw = (fc & 0x3fff_ffff) as usize;
        if compressed && raw % 2 != 0 {
            return None;
        }
        let offset = if compressed { raw / 2 } else { raw };
        let count = (end - begin).checked_mul(if compressed { 1 } else { 2 })?;
        if offset.checked_add(count)? > cb_mac {
            return None;
        }
    }
    Some(())
}

/// Conservative format admission; not a substitute for the separate malware scan.
pub fn is_passive_word(bytes: &[u8]) -> bool {
    validate(bytes).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    const DOC: &[u8] = include_bytes!("../../../apps/web/tests/fixtures/synthetic-word97.doc");

    #[test]
    fn real_word_and_wrong_containers() {
        assert!(is_passive_word(DOC));
        assert!(!is_passive_word(&DOC[..1024]));
        assert!(!is_passive_word(&MAGIC));
        assert!(!is_passive_word(b"PK\x03\x04"));
        assert!(!is_passive_word(include_bytes!(
            "../../../apps/web/tests/fixtures/synthetic-word97-converted.docx"
        )));
    }

    #[test]
    fn scanner_probe_preserves_container_admission() {
        let sector_size = 1usize << u16_at(DOC, 30).unwrap();
        let mut bytes = DOC.to_vec();
        bytes.resize(bytes.len() + sector_size, 0);
        let marker = b"FINANCE_SYNTHETIC_SCAN_PROBE_2026";
        bytes[DOC.len()..DOC.len() + marker.len()].copy_from_slice(marker);
        assert!(is_passive_word(&bytes));
    }

    #[test]
    fn rejects_cycles_and_untrusted_streams() {
        let mut b = DOC.to_vec();
        let size = 1usize << u16_at(&b, 30).unwrap();
        let fat = u32_at(&b, 76).unwrap() as usize;
        let dir = u32_at(&b, 48).unwrap() as usize;
        let offset = (fat + 1) * size + dir * 4;
        b[offset..offset + 4].copy_from_slice(&(dir as u32).to_le_bytes());
        assert!(!is_passive_word(&b));

        let mut b = DOC.to_vec();
        // Insert a storage node into the actual directory, not a filename heuristic.
        b[(dir + 1) * size + 128 + 66] = 1;
        assert!(!is_passive_word(&b));
    }
}
