//! SIGN-060/061/062/066/067: typed private adapter boundary.
//! No invented provider endpoint, live credentials, OTP, or private keys.
//! Contract evidence, trusted policy and provider authentication are established
//! by the caller; these validators do not perform cryptographic verification.
use finance_shared::ids::{ActorId, CommandId, CompanyScope, CorrelationId, ResourceId};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Provider {
    ViettelMySign,
    VnptSmartCa,
    UsbToken,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Environment {
    Sandbox,
    Production,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Activation {
    NotConfigured,
    SandboxOnly,
    ProductionEnabled,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DigestAlgorithm {
    Sha256,
    Sha384,
    Sha512,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DigestKind {
    // Hash of the DER-encoded CMS signed attributes (not the whole PDF).
    CmsSignedAttributes,
    // Other provider formats require an approved contract and a new typed case.
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Digest {
    algorithm: DigestAlgorithm,
    bytes: Vec<u8>,
}

impl Digest {
    pub fn new(algorithm: DigestAlgorithm, bytes: Vec<u8>) -> Result<Self, Error> {
        let size = match algorithm {
            DigestAlgorithm::Sha256 => 32,
            DigestAlgorithm::Sha384 => 48,
            DigestAlgorithm::Sha512 => 64,
        };
        if bytes.len() != size {
            return Err(Error::InvalidDigest);
        }
        Ok(Self { algorithm, bytes })
    }

    pub fn algorithm(&self) -> DigestAlgorithm {
        self.algorithm
    }

    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Profile {
    BaselineB,
    BaselineT,
    BaselineLt,
    BaselineLta,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Capabilities {
    pub provider: Provider,
    pub environment: Environment,
    pub activation: Activation,
    pub approved_contract_hash: Option<[u8; 32]>,
    pub algorithms: Vec<DigestAlgorithm>,
    pub digest_kind: DigestKind,
    pub supports_batch: bool,
    pub max_batch: u16,
    pub authenticated_status: bool,
    pub authenticated_callback: bool,
    pub idempotent_submit: bool,
    pub cancel: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    NotConfigured,
    Unsupported,
    InvalidDigest,
    InvalidBinding,
    Expired,
    Unverified,
    Indeterminate,
    ProviderConflict,
    Transport,
}

impl Capabilities {
    pub fn check(&self, request: &Request, now_unix: u64) -> Result<(), Error> {
        if self.approved_contract_hash.is_none()
            || self.activation == Activation::NotConfigured
            || (self.activation == Activation::SandboxOnly
                && self.environment != Environment::Sandbox)
        {
            return Err(Error::NotConfigured);
        }
        if self.provider != request.provider || self.environment != request.environment {
            return Err(Error::InvalidBinding);
        }
        // Without authoritative status and safe submission semantics an
        // automated retry cannot distinguish success from timeout.
        if !self.authenticated_status
            || !self.idempotent_submit
            || !self.algorithms.contains(&request.digest.algorithm())
            || self.digest_kind != request.digest_kind
        {
            return Err(Error::Unsupported);
        }
        if now_unix >= request.expires_unix {
            return Err(Error::Expired);
        }
        if request.artifact_version == 0
            || request.fence == 0
            || request.expires_unix - now_unix > 1800
        {
            return Err(Error::InvalidBinding);
        }
        Ok(())
    }

    pub fn check_batch_size(&self, size: usize) -> Result<(), Error> {
        if size == 0
            || self.max_batch == 0
            || size > usize::from(self.max_batch)
            || (size > 1 && !self.supports_batch)
        {
            return Err(Error::Unsupported);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Request {
    pub scope: CompanyScope,
    pub envelope: ResourceId,
    pub revision: ResourceId,
    pub document: ResourceId,
    pub field: ResourceId,
    pub participant: ResourceId,
    pub actor: ActorId,
    pub transaction: ResourceId,
    pub command: CommandId,
    pub correlation: CorrelationId,
    pub business_hash: [u8; 32],
    pub artifact_version: u64,
    pub artifact_hash: [u8; 32],
    pub prepared_pdf_hash: [u8; 32],
    pub certificate_fingerprint: [u8; 32],
    pub digest_kind: DigestKind,
    pub digest: Digest,
    pub consent_hash: [u8; 32],
    pub provider: Provider,
    pub environment: Environment,
    pub profile: Profile,
    pub fence: u64,
    pub expires_unix: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProviderStatus {
    AuthorizationRequired,
    Pending,
    Unknown,
    UserDeclined,
    AuthorizationExpired,
    CertificateRevoked,
    Failed,
    Cancelled,
    SignatureReceived,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Observation {
    pub provider: Provider,
    pub environment: Environment,
    pub transaction: ResourceId,
    pub provider_request_id: String,
    pub status: ProviderStatus,
    pub raw_status: String,
    pub observed_unix: u64,
    pub evidence_hash: [u8; 32],
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SignatureResult {
    pub observation: Observation,
    pub digest: Digest,
    pub certificate_fingerprint: [u8; 32],
    // A raw signature value, not a signed PDF or a verified certificate chain.
    pub signature: Vec<u8>,
}

fn valid_provider_text(value: &str, limit: usize) -> bool {
    !value.is_empty() && value.len() <= limit && !value.chars().any(char::is_control)
}

/// Only a provider-authenticated result can enter the PDF verifier.
/// The result still needs independent cryptographic and PDF validation.
pub fn validate_result_binding(
    request: &Request,
    provider_request_id: &str,
    result: &SignatureResult,
    authenticated: bool,
) -> Result<(), Error> {
    if !authenticated {
        return Err(Error::Unverified);
    }
    let o = &result.observation;
    if !valid_provider_text(provider_request_id, 256)
        || !valid_provider_text(&o.raw_status, 128)
        || o.provider != request.provider
        || o.environment != request.environment
        || o.transaction != request.transaction
        || o.provider_request_id != provider_request_id
        || result.digest != request.digest
        || result.certificate_fingerprint != request.certificate_fingerprint
    {
        return Err(Error::ProviderConflict);
    }
    if o.status != ProviderStatus::SignatureReceived {
        return Err(Error::Indeterminate);
    }
    if result.signature.is_empty() || result.signature.len() > 16 * 1024 {
        return Err(Error::InvalidBinding);
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Check {
    Valid,
    Invalid,
    Indeterminate,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Validation {
    pub integrity: Check,
    pub trust: Check,
    pub revocation: Check,
    pub permitted_changes: Check,
    pub prior_signatures: Check,
    pub signature_timestamp: Check,
    pub long_term_material: Check,
    pub archival_timestamp: Check,
}

pub fn profile_result(required: Profile, checks: Validation) -> Check {
    let mut required_checks = vec![
        checks.integrity,
        checks.trust,
        checks.revocation,
        checks.permitted_changes,
        checks.prior_signatures,
    ];
    if required != Profile::BaselineB {
        required_checks.push(checks.signature_timestamp);
    }
    if matches!(required, Profile::BaselineLt | Profile::BaselineLta) {
        required_checks.push(checks.long_term_material);
    }
    if required == Profile::BaselineLta {
        required_checks.push(checks.archival_timestamp);
    }
    if required_checks.contains(&Check::Invalid) {
        Check::Invalid
    } else if required_checks.contains(&Check::Indeterminate) {
        Check::Indeterminate
    } else {
        Check::Valid
    }
}

/// Private worker-facing port. Concrete implementations require reviewed,
/// version-specific provider documentation; no stub implementation reports success.
pub trait CaPort {
    fn capabilities(&self) -> Result<Capabilities, Error>;
    fn submit(
        &self,
        request: &Request,
    ) -> impl std::future::Future<Output = Result<Observation, Error>> + Send;
    fn query_status(
        &self,
        request: &Request,
        provider_request_id: &str,
    ) -> impl std::future::Future<Output = Result<Observation, Error>> + Send;
    fn fetch_result(
        &self,
        request: &Request,
        provider_request_id: &str,
    ) -> impl std::future::Future<Output = Result<SignatureResult, Error>> + Send;
    fn cancel_if_supported(
        &self,
        request: &Request,
        provider_request_id: &str,
    ) -> impl std::future::Future<Output = Result<Observation, Error>> + Send;
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn id<T: TryFrom<Uuid>>(n: u128) -> T {
        T::try_from(Uuid::from_u128(n)).ok().unwrap()
    }

    fn request() -> Request {
        Request {
            scope: CompanyScope {
                tenant: id(1),
                company: id(2),
            },
            envelope: id(3),
            revision: id(4),
            document: id(5),
            field: id(6),
            participant: id(7),
            actor: id(8),
            transaction: id(9),
            command: id(10),
            correlation: id(11),
            business_hash: [1; 32],
            artifact_version: 1,
            artifact_hash: [2; 32],
            prepared_pdf_hash: [3; 32],
            certificate_fingerprint: [4; 32],
            digest_kind: DigestKind::CmsSignedAttributes,
            digest: Digest::new(DigestAlgorithm::Sha256, vec![5; 32]).unwrap(),
            consent_hash: [6; 32],
            provider: Provider::ViettelMySign,
            environment: Environment::Sandbox,
            profile: Profile::BaselineT,
            fence: 1,
            expires_unix: 1200,
        }
    }

    #[test]
    fn capability_does_not_activate_unconfigured_provider() {
        let request = request();
        let mut cap = Capabilities {
            provider: request.provider,
            environment: request.environment,
            activation: Activation::NotConfigured,
            approved_contract_hash: None,
            algorithms: vec![DigestAlgorithm::Sha256],
            digest_kind: DigestKind::CmsSignedAttributes,
            supports_batch: false,
            max_batch: 1,
            authenticated_status: true,
            authenticated_callback: false,
            idempotent_submit: true,
            cancel: false,
        };
        assert_eq!(cap.check(&request, 1000), Err(Error::NotConfigured));
        cap.activation = Activation::SandboxOnly;
        cap.approved_contract_hash = Some([9; 32]);
        assert_eq!(cap.check(&request, 1000), Ok(()));
        assert_eq!(cap.check(&request, 1200), Err(Error::Expired));
        assert_eq!(cap.check_batch_size(2), Err(Error::Unsupported));
        cap.idempotent_submit = false;
        assert_eq!(cap.check(&request, 1000), Err(Error::Unsupported));
    }

    #[test]
    fn mismatched_or_unverified_provider_result_is_never_accepted() {
        let request = request();
        let mut result = SignatureResult {
            observation: Observation {
                provider: request.provider,
                environment: request.environment,
                transaction: request.transaction,
                provider_request_id: "synthetic-id".into(),
                status: ProviderStatus::SignatureReceived,
                raw_status: "fixture".into(),
                observed_unix: 1100,
                evidence_hash: [7; 32],
            },
            digest: request.digest.clone(),
            certificate_fingerprint: request.certificate_fingerprint,
            signature: vec![1, 2, 3],
        };
        assert_eq!(
            validate_result_binding(&request, "synthetic-id", &result, false),
            Err(Error::Unverified)
        );
        assert_eq!(
            validate_result_binding(&request, "wrong-id", &result, true),
            Err(Error::ProviderConflict)
        );
        assert_eq!(
            validate_result_binding(&request, "synthetic-id", &result, true),
            Ok(())
        );
        result.certificate_fingerprint = [0; 32];
        assert_eq!(
            validate_result_binding(&request, "synthetic-id", &result, true),
            Err(Error::ProviderConflict)
        );
    }

    #[test]
    fn higher_pades_profile_requires_evidence() {
        let mut report = Validation {
            integrity: Check::Valid,
            trust: Check::Valid,
            revocation: Check::Valid,
            permitted_changes: Check::Valid,
            prior_signatures: Check::Valid,
            signature_timestamp: Check::Valid,
            long_term_material: Check::Indeterminate,
            archival_timestamp: Check::Indeterminate,
        };
        assert_eq!(profile_result(Profile::BaselineT, report), Check::Valid);
        assert_eq!(
            profile_result(Profile::BaselineLt, report),
            Check::Indeterminate
        );
        report.long_term_material = Check::Valid;
        assert_eq!(
            profile_result(Profile::BaselineLta, report),
            Check::Indeterminate
        );
        report.integrity = Check::Invalid;
        assert_eq!(profile_result(Profile::BaselineB, report), Check::Invalid);
        assert_eq!(
            Digest::new(DigestAlgorithm::Sha256, vec![1; 31]),
            Err(Error::InvalidDigest)
        );
    }
}
