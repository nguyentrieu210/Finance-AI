//! Native, fail-closed ports of the repository's static qualification checks.
//!
//! These checks establish technical consistency only. They do not substitute for
//! the independent OpenAPI structural validator or runtime/business acceptance.
use regex::Regex;
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

pub type Check<T> = Result<T, String>;
pub const HTTP_METHODS: [&str; 8] = [
    "get", "put", "post", "delete", "options", "head", "patch", "trace",
];
const MUTATING_METHODS: [&str; 4] = ["post", "put", "patch", "delete"];

fn require(condition: bool, message: impl Into<String>) -> Check<()> {
    if condition {
        Ok(())
    } else {
        Err(message.into())
    }
}
fn mapping<'a>(value: &'a Value, context: &str) -> Check<&'a Map<String, Value>> {
    value
        .as_object()
        .ok_or_else(|| format!("{context}: expected mapping"))
}
fn sequence<'a>(value: &'a Value, context: &str) -> Check<&'a Vec<Value>> {
    value
        .as_array()
        .ok_or_else(|| format!("{context}: expected list"))
}
fn string<'a>(value: &'a Value, context: &str) -> Check<&'a str> {
    value
        .as_str()
        .ok_or_else(|| format!("{context}: expected string"))
}
fn field<'a>(value: &'a Value, key: &str) -> Check<&'a Value> {
    mapping(value, key)?
        .get(key)
        .ok_or_else(|| format!("missing {key}"))
}
fn string_field<'a>(value: &'a Value, key: &str) -> Check<&'a str> {
    string(field(value, key)?, key)
}
fn strings(value: &Value, context: &str) -> Check<Vec<String>> {
    sequence(value, context)?
        .iter()
        .map(|v| string(v, context).map(str::to_owned))
        .collect()
}
fn set(values: impl IntoIterator<Item = String>) -> BTreeSet<String> {
    values.into_iter().collect()
}
fn names(value: &Value, context: &str) -> Check<BTreeSet<String>> {
    Ok(set(mapping(value, context)?.keys().cloned()))
}
fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) | Some(Value::Bool(false)) => false,
        Some(Value::Number(v)) => v.as_f64() != Some(0.0),
        Some(Value::String(v)) => !v.is_empty(),
        Some(Value::Array(v)) => !v.is_empty(),
        Some(Value::Object(v)) => !v.is_empty(),
        Some(Value::Bool(true)) => true,
    }
}
fn read_text(path: &Path) -> Check<String> {
    let metadata = fs::metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    require(
        metadata.len() <= 32 * 1024 * 1024,
        format!("{}: input exceeds 32 MiB", path.display()),
    )?;
    fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))
}
fn yaml_json(value: serde_yaml::Value) -> Check<Value> {
    match value {
        serde_yaml::Value::Null => Ok(Value::Null),
        serde_yaml::Value::Bool(v) => Ok(v.into()),
        serde_yaml::Value::Number(v) => serde_json::to_value(v).map_err(|e| e.to_string()),
        serde_yaml::Value::String(v) => Ok(v.into()),
        serde_yaml::Value::Sequence(v) => v
            .into_iter()
            .map(yaml_json)
            .collect::<Check<Vec<_>>>()
            .map(Value::Array),
        serde_yaml::Value::Mapping(v) => {
            let mut out = Map::new();
            for (k, v) in v {
                let key = match k {
                    serde_yaml::Value::String(v) => v,
                    serde_yaml::Value::Number(v) => v.to_string(),
                    serde_yaml::Value::Bool(v) => v.to_string(),
                    _ => return Err("non-scalar YAML mapping key".into()),
                };
                require(
                    !out.contains_key(&key),
                    format!("duplicate YAML mapping key {key}"),
                )?;
                out.insert(key, yaml_json(v)?);
            }
            Ok(Value::Object(out))
        }
        serde_yaml::Value::Tagged(_) => Err("tagged YAML values are not allowed".into()),
    }
}
pub fn load_yaml(path: &Path) -> Check<Value> {
    let mut value: serde_yaml::Value =
        serde_yaml::from_str(&read_text(path)?).map_err(|e| format!("{}: {e}", path.display()))?;
    value
        .apply_merge()
        .map_err(|e| format!("{}: {e}", path.display()))?;
    yaml_json(value)
}
fn load_json(path: &Path) -> Check<Value> {
    serde_json::from_str(&read_text(path)?).map_err(|e| format!("{}: {e}", path.display()))
}

/// Operation parameters override Path Item parameters with the same (name, in).
/// The insertion order is retained, matching the original effective-parameter map.
pub fn effective_parameters(path_item: &Value, operation: &Value) -> Check<Vec<Value>> {
    mapping(path_item, "Path Item")?;
    mapping(operation, "Operation")?;
    let mut effective = Vec::new();
    let mut indices = BTreeMap::new();
    for (owner, context) in [(path_item, "Path Item"), (operation, "Operation")] {
        if let Some(value) = owner.get("parameters") {
            let parameters = value
                .as_array()
                .ok_or_else(|| format!("{context} parameters must be a list"))?;
            for parameter in parameters {
                mapping(parameter, "OpenAPI parameter must be a mapping")?;
                let key = (
                    string_field(parameter, "name")?.to_owned(),
                    string_field(parameter, "in")?.to_owned(),
                );
                if let Some(&index) = indices.get(&key) {
                    effective[index] = parameter.clone();
                } else {
                    indices.insert(key, effective.len());
                    effective.push(parameter.clone());
                }
            }
        }
    }
    Ok(effective)
}
pub fn validate_operation_parameters(
    path: &str,
    method: &str,
    path_item: &Value,
    operation: &Value,
) -> Check<()> {
    let parameters = effective_parameters(path_item, operation)?;
    let placeholders = set(Regex::new(r"\{(\w+)\}")
        .expect("constant regex")
        .captures_iter(path)
        .map(|m| m[1].to_owned()));
    let declared = set(parameters
        .iter()
        .filter(|p| p["in"] == "path")
        .map(|p| p["name"].as_str().expect("validated parameter").to_owned()));
    require(
        placeholders == declared,
        format!(
            "{path} {method}: path placeholders {placeholders:?} do not match declared parameters {declared:?}"
        ),
    )?;
    if MUTATING_METHODS.contains(&method)
        && operation.get("x-idempotent") != Some(&Value::Bool(true))
    {
        require(
            parameters.iter().any(|p| {
                p["name"] == "Idempotency-Key" && p["in"] == "header" && p["required"] == true
            }),
            format!("{path} {method}: required Idempotency-Key parameter missing"),
        )?;
    }
    Ok(())
}
pub fn validate_path_item_parameters(path: &str, item: &Value) -> Check<()> {
    for (method, operation) in mapping(item, &format!("{path}: path item must be a mapping"))? {
        if HTTP_METHODS.contains(&method.as_str()) {
            mapping(
                operation,
                &format!("{path} {method}: operation must be a mapping"),
            )?;
            validate_operation_parameters(path, method, item, operation)?;
        }
    }
    Ok(())
}

#[derive(Debug, PartialEq)]
pub struct HttpSummary {
    pub commands: usize,
    pub versioned: usize,
}

pub fn validate_http_contract(api: &Value) -> Check<HttpSummary> {
    let mut counts = HttpSummary {
        commands: 0,
        versioned: 0,
    };
    let targets = [
        "dossiers",
        "organizations",
        "memberships",
        "policies",
        "rules",
        "forms",
        "templates",
        "workflows",
        "references",
        "risks",
        "reconciliation",
    ];
    let paths = field(api, "paths")?;
    for (path, item) in mapping(paths, "paths")? {
        for (method, operation) in mapping(item, path)? {
            if !HTTP_METHODS.contains(&method.as_str()) {
                continue;
            }
            validate_operation_parameters(path, method, item, operation)?;
            let effective = effective_parameters(item, operation)?;
            let mut params = BTreeMap::new();
            for parameter in &effective {
                params.insert(string_field(parameter, "name")?, parameter);
            }
            let responses = mapping(field(operation, "responses")?, "responses")?;
            let success: Vec<&Value> = responses
                .iter()
                .filter(|(key, _)| key.starts_with('2'))
                .map(|(_, value)| value)
                .collect();
            require(
                !params.contains_key("If-Match"),
                format!("{path}: HTTP If-Match conflates aggregate version"),
            )?;
            require(
                success
                    .iter()
                    .all(|r| r.get("headers").and_then(|h| h.get("ETag")).is_none()),
                format!("{path}: HTTP ETag conflates aggregate version"),
            )?;
            if MUTATING_METHODS.contains(&method.as_str()) {
                counts.commands += 1;
                if operation.get("x-idempotent") != Some(&Value::Bool(true)) {
                    let key = params
                        .get("Idempotency-Key")
                        .ok_or_else(|| format!("{path} {method}: Idempotency-Key missing"))?;
                    require(
                        key["required"] == true && key["in"] == "header",
                        format!("{path} {method}: required idempotency header"),
                    )?;
                    let schema = field(key, "schema")?;
                    require(
                        schema["type"] == "string"
                            && schema["minLength"] == 1
                            && schema["maxLength"] == 128
                            && schema["pattern"] == r"^[A-Za-z0-9._~-]+$",
                        format!("{path} {method}: Idempotency-Key schema changed"),
                    )?;
                }
            }
            let version_headers = || {
                success.iter().all(|r| {
                    r.get("headers")
                        .and_then(|h| h.get("Finance-Version"))
                        .and_then(|h| h.get("required"))
                        == Some(&Value::Bool(true))
                })
            };
            if let Some(version) = params.get("If-Finance-Version") {
                counts.versioned += 1;
                require(
                    truthy(version.get("required")),
                    format!("{path}: If-Finance-Version must be required"),
                )?;
                require(
                    path.split('/')
                        .nth(2)
                        .is_some_and(|target| targets.contains(&target)),
                    format!("{path}: unknown versioned aggregate"),
                )?;
                require(
                    version_headers(),
                    format!("{path}: Finance-Version success header missing"),
                )?;
                require(
                    responses.contains_key("400") && responses.contains_key("409"),
                    format!("{path}: missing malformed/stale version responses"),
                )?;
            }
            if method == "get"
                && ["/v1/dossiers/{dossier_id}", "/v1/policies/{item_id}"].contains(&path.as_str())
            {
                require(
                    version_headers(),
                    format!("{path}: aggregate read version missing"),
                )?;
            }
            if method == "get"
                && [
                    "/v1/dossiers/{dossier_id}/documents",
                    "/v1/evidence/{evidence_id}",
                ]
                .contains(&path.as_str())
            {
                require(
                    success.iter().all(|r| {
                        r.get("headers")
                            .and_then(|h| h.get("Finance-Version"))
                            .is_none()
                    }),
                    format!("{path}: child read exposes misleading aggregate version"),
                )?;
            }
            if method == "get" && path == "/v1/dossiers" {
                require(
                    ["company_id", "kind", "status", "updated_from", "updated_to"]
                        .iter()
                        .all(|key| params.contains_key(key)),
                    "dossier scoped filters missing",
                )?;
            }
        }
    }
    require(
        counts.commands > 0 && counts.versioned > 0,
        "no command/version guard contracts found",
    )?;
    // The original check requires the create operation to exist, even though it
    // validates its metadata shape through the UploadIntent schema.
    let _create = field(field(paths, "/v1/dossiers/{dossier_id}/documents")?, "post")?;
    let grant = field(
        field(
            paths,
            "/v1/dossiers/{dossier_id}/documents/{document_id}/upload-grants",
        )?,
        "post",
    )?;
    let finalize = field(
        field(
            paths,
            "/v1/dossiers/{dossier_id}/documents/{document_id}/finalize",
        )?,
        "post",
    )?;
    let schemas = field(field(api, "components")?, "schemas")?;
    require(
        field(field(schemas, "UploadIntent")?, "properties")?
            .get("upload_url")
            .is_none(),
        "UploadIntent must not contain upload_url",
    )?;
    let grant_required = set(strings(
        field(field(schemas, "UploadGrant")?, "required")?,
        "UploadGrant.required",
    )?);
    require(
        grant_required
            == set([
                "document_id",
                "generation",
                "upload_url",
                "expires_at",
                "content_type",
                "checksum_sha256_base64",
            ]
            .map(str::to_owned)),
        "UploadGrant required fields changed",
    )?;
    let grant_201 = field(field(grant, "responses")?, "201")?;
    let grant_ref = field(
        field(field(grant_201, "content")?, "application/json")?,
        "schema",
    )?;
    require(
        string_field(grant_ref, "$ref")?.ends_with("/UploadGrant"),
        "grant response must reference UploadGrant",
    )?;
    require(
        string_field(field(field(grant, "responses")?, "409")?, "description")?
            .contains("UPLOAD_GRANT_INACTIVE"),
        "inactive upload grant replay must be rejected",
    )?;
    let final_schema = field(
        field(field(finalize, "requestBody")?, "content")?,
        "application/json",
    )?;
    require(
        set(strings(
            field(field(final_schema, "schema")?, "required")?,
            "finalize.required",
        )?) == set(["generation", "sha256"].map(str::to_owned)),
        "finalize must bind generation and sha256",
    )?;
    let states = field(
        field(field(field(schemas, "Document")?, "properties")?, "state")?,
        "enum",
    )?;
    require(
        sequence(states, "Document.state.enum")?.contains(&Value::String("PENDING_UPLOAD".into())),
        "PENDING_UPLOAD state missing",
    )?;
    Ok(counts)
}

#[derive(Debug, PartialEq)]
pub struct SpecSummary {
    pub tasks: usize,
    pub levels: usize,
    pub max_ready: usize,
    pub requirements: usize,
    pub acceptance: usize,
    pub operations: usize,
    pub paths: usize,
}

pub fn validate_spec_documents(
    tasks: &Value,
    requirements: &Value,
    acceptance: &Value,
    api: &Value,
    dsl: &Value,
    dsl_exists: bool,
) -> Check<SpecSummary> {
    let tasks = sequence(tasks, "task graph")?;
    let requirements = sequence(requirements, "requirements")?;
    let acceptance = sequence(acceptance, "acceptance")?;
    let task_ids = set(tasks
        .iter()
        .map(|t| string_field(t, "id").map(str::to_owned))
        .collect::<Check<Vec<_>>>()?);
    require(task_ids.len() == tasks.len(), "duplicate task ID")?;
    let mut remaining = BTreeMap::new();
    for task in tasks {
        let id = string_field(task, "id")?.to_owned();
        let dependencies = set(strings(field(task, "depends")?, "depends")?);
        require(
            dependencies.is_subset(&task_ids) && !dependencies.contains(&id),
            format!("{id}: missing or self dependency"),
        )?;
        remaining.insert(id, dependencies);
    }
    let mut waves = Vec::new();
    while !remaining.is_empty() {
        let ready = set(remaining
            .iter()
            .filter(|(_, d)| d.is_empty())
            .map(|(id, _)| id.clone()));
        require(!ready.is_empty(), "cycle")?;
        for id in &ready {
            remaining.remove(id);
        }
        for dependencies in remaining.values_mut() {
            dependencies.retain(|id| !ready.contains(id));
        }
        waves.push(ready.len());
    }
    require(!waves.is_empty(), "task graph must not be empty")?;
    let req_ids = set(requirements
        .iter()
        .map(|r| string_field(r, "id").map(str::to_owned))
        .collect::<Check<Vec<_>>>()?);
    let at_ids = set(acceptance
        .iter()
        .map(|a| string_field(a, "id").map(str::to_owned))
        .collect::<Check<Vec<_>>>()?);
    require(
        req_ids.len() == requirements.len() && at_ids.len() == acceptance.len(),
        "duplicate requirement/acceptance ID",
    )?;
    for requirement in requirements {
        require(
            at_ids.contains(string_field(requirement, "test")?),
            "requirement references unknown acceptance test",
        )?;
    }
    let mut covered = BTreeSet::new();
    for task in tasks {
        let task_reqs = set(strings(field(task, "requirements")?, "task.requirements")?);
        require(
            task_reqs.is_subset(&req_ids),
            "task references unknown requirement",
        )?;
        covered.extend(task_reqs);
    }
    require(
        req_ids == covered,
        "requirements not exactly covered by task graph",
    )?;
    for case in acceptance {
        let requirement = string_field(case, "requirement")?;
        require(
            requirement == "SYSTEM" || req_ids.contains(requirement),
            "acceptance references unknown requirement",
        )?;
    }
    let paths = mapping(field(api, "paths")?, "paths")?;
    let mut operation_ids = BTreeSet::new();
    let mut operations = 0;
    for (path, path_item) in paths {
        validate_path_item_parameters(path, path_item)?;
        for (method, operation) in mapping(path_item, "path item")? {
            if HTTP_METHODS.contains(&method.as_str()) {
                operations += 1;
                require(
                    operation_ids.insert(string_field(operation, "operationId")?.to_owned()),
                    "duplicate operationId",
                )?;
            }
        }
    }
    let schemas = mapping(field(field(api, "components")?, "schemas")?, "schemas")?;
    fn walk(value: &Value, schemas: &Map<String, Value>, dsl_exists: bool) -> Check<()> {
        match value {
            Value::Object(object) => {
                require(
                    object.get("additionalProperties") != Some(&Value::Bool(true)),
                    "unbounded additionalProperties",
                )?;
                if let Some(reference) = object.get("$ref") {
                    let reference = string(reference, "$ref")?;
                    require(
                        (reference.starts_with("#/components/schemas/")
                            && reference
                                .rsplit('/')
                                .next()
                                .is_some_and(|name| schemas.contains_key(name)))
                            || (reference == "./rule-dsl.schema.json" && dsl_exists),
                        format!("unresolved or disallowed reference {reference}"),
                    )?;
                }
                for child in object.values() {
                    walk(child, schemas, dsl_exists)?;
                }
            }
            Value::Array(values) => {
                for child in values {
                    walk(child, schemas, dsl_exists)?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    walk(api, schemas, dsl_exists)?;
    // Unlike the optional Python import, missing native schema support is a
    // compile failure. No run may claim a validated DSL without checking it.
    jsonschema::draft202012::meta::validate(dsl)
        .map_err(|e| format!("invalid Draft202012 DSL schema: {e}"))?;
    Ok(SpecSummary {
        tasks: tasks.len(),
        levels: waves.len(),
        max_ready: *waves.iter().max().expect("nonempty graph"),
        requirements: requirements.len(),
        acceptance: acceptance.len(),
        operations,
        paths: paths.len(),
    })
}

#[derive(Debug, PartialEq)]
pub struct TableSummary {
    pub migrations: usize,
    pub tables: usize,
    pub entities: usize,
}

pub fn validate_table_registry(
    registry: &Value,
    spec: &str,
    migrations: &[(String, String)],
) -> Check<TableSummary> {
    require(
        registry["status"] == "TECHNICAL_DRAFT",
        "table registry must remain TECHNICAL_DRAFT",
    )?;
    let groups = sequence(field(registry, "groups")?, "groups")?;
    require(groups.len() == 24, "table registry must contain 24 owners")?;
    let owners = set(groups
        .iter()
        .map(|g| string_field(g, "owner").map(str::to_owned))
        .collect::<Check<Vec<_>>>()?);
    require(
        owners == set((1..=24).map(|i| format!("A{i:02}"))),
        "table owner inventory changed",
    )?;
    let mut all_tables = Vec::new();
    for group in groups {
        all_tables.extend(strings(field(group, "tables")?, "tables")?);
        require(
            truthy(group.get("invariants")),
            "table owner invariants missing",
        )?;
    }
    let tables = set(all_tables.iter().cloned());
    require(
        tables.len() == all_tables.len(),
        "duplicate table ownership",
    )?;
    let table_name = Regex::new(r"\A[a-z][a-z0-9_]*\z").expect("constant regex");
    require(
        tables.iter().all(|t| table_name.is_match(t)),
        "invalid table name",
    )?;
    let mut expected = BTreeSet::new();
    for line in spec
        .lines()
        .filter(|l| l.starts_with("| ") && !l.starts_with("| Entity") && !l.starts_with("|---"))
    {
        let cell = line.split('|').nth(1).ok_or("invalid entity row")?.trim();
        for table in cell.split(" / ") {
            require(
                table_name.is_match(table),
                format!("invalid logical entity {table}"),
            )?;
            expected.insert(table.to_owned());
        }
    }
    require(
        expected.is_subset(&tables),
        format!(
            "logical entities missing from registry: {:?}",
            expected.difference(&tables).collect::<Vec<_>>()
        ),
    )?;
    require(
        ["upload_intent", "upload_grant"]
            .iter()
            .all(|t| tables.contains(*t)),
        "upload intent/grant ownership missing",
    )?;
    let baseline = format!(
        "{}_foundation.sql",
        string_field(registry, "migration_baseline")?
    );
    require(
        migrations.iter().any(|(name, _)| name == &baseline),
        "foundation migration baseline missing",
    )?;
    let migration_name = Regex::new(r"\A([0-9]+)_[^/]+\.sql\z").expect("constant regex");
    let ddl = Regex::new(r"CREATE TABLE\s+finance\.([a-z][a-z0-9_]*)").expect("constant regex");
    let mut versions = BTreeMap::new();
    let mut created = BTreeSet::new();
    for (name, sql) in migrations {
        let captures = migration_name
            .captures(name)
            .ok_or_else(|| format!("invalid migration filename: {name}"))?;
        // SQLx numeric IDs compare numerically, including leading zero aliases.
        // Normalize decimal text without machine-integer overflow/truncation.
        let version = captures[1].trim_start_matches('0');
        let version = if version.is_empty() { "0" } else { version };
        if let Some(previous) = versions.insert(version.to_owned(), name) {
            return Err(format!(
                "duplicate migration version {version}: {previous} and {name}"
            ));
        }
        created.extend(ddl.captures_iter(sql).map(|m| m[1].to_owned()));
    }
    require(
        created == tables,
        format!(
            "DDL mismatch: missing_ddl={:?}, unregistered_ddl={:?}",
            tables.difference(&created).collect::<Vec<_>>(),
            created.difference(&tables).collect::<Vec<_>>()
        ),
    )?;
    Ok(TableSummary {
        migrations: versions.len(),
        tables: tables.len(),
        entities: expected.len(),
    })
}

const RESULTS: [(&str, &str); 10] = [
    ("PREFLIGHT_RESULT", "preflight"),
    ("VERIFY_RESULT", "verify"),
    ("RESTORE_RESULT", "restore-drill"),
    ("S3_RESULT", "s3-capability"),
    ("OCR_RESULT", "ocr-vietnamese-baseline"),
    ("PDF_RESULT", "pdf-renderer"),
    ("PADDLE_RESULT", "paddle-ocr"),
    ("QUALITY_RESULT", "ocr-quality"),
    ("OFFICE_RESULT", "office-export"),
    ("PADDLE_V3_RESULT", "paddle-ocr-v3-candidate"),
];
fn required_gate_jobs(name: &str) -> BTreeSet<String> {
    set(RESULTS
        .iter()
        .filter(|(_, job)| match name {
            "G02" => *job == "verify" || *job == "preflight",
            "G03" => *job != "restore-drill" && *job != "paddle-ocr-v3-candidate",
            _ => true,
        })
        .map(|(_, job)| (*job).to_owned()))
}
pub fn validate_system_gates(manifest: &Value, workflow: &Value) -> Check<()> {
    require(manifest["version"] == 1, "gate manifest version must be 1")?;
    let gates = field(manifest, "gates")?;
    let gate_names = ["G02", "G03", "G04_TECHNICAL"];
    require(
        names(gates, "gates")? == set(gate_names.map(str::to_owned)),
        "only G02/G03/G04_TECHNICAL may be claimed; full G04 requires external evidence",
    )?;
    let jobs = field(workflow, "jobs")?;
    let job_names = names(jobs, "jobs")?;
    for name in gate_names {
        let gate = field(gates, name)?;
        require(
            gate["kind"] == "technical",
            format!("{name}: gate kind must be technical"),
        )?;
        let evidence = strings(field(gate, "evidence")?, "evidence")?;
        let distinct = set(evidence.iter().cloned());
        require(
            !evidence.is_empty() && evidence.len() == distinct.len(),
            format!("{name}: empty or duplicate evidence"),
        )?;
        require(
            distinct.is_subset(&job_names),
            format!("{name}: unknown workflow jobs"),
        )?;
        require(
            truthy(gate.get("proves")),
            format!("{name}: no proof declaration"),
        )?;
    }
    let external = sequence(
        field(manifest, "external_dependencies")?,
        "external_dependencies",
    )?;
    let mut by_id = BTreeMap::new();
    for dependency in external {
        require(
            by_id
                .insert(string_field(dependency, "id")?, dependency)
                .is_none(),
            "duplicate external dependency",
        )?;
    }
    for (gate, ids) in [
        (
            "G04",
            &[
                "CORPUS",
                "FINANCE_SIGNOFF",
                "SECURITY_SIGNOFF",
                "STAGING_CAPACITY",
                "RECOVERY_TARGETS",
            ][..],
        ),
        ("G05", &["X01", "X02", "X03"][..]),
    ] {
        for id in ids {
            let item = by_id
                .get(id)
                .ok_or_else(|| format!("{id}: missing release blocker"))?;
            require(
                item["state"] == "blocked"
                    && item["required_for"] == gate
                    && truthy(item.get("evidence")),
                format!("{id}: missing release blocker"),
            )?;
        }
    }
    for name in gate_names {
        let evidence = strings(field(field(gates, name)?, "evidence")?, "evidence")?;
        let required = required_gate_jobs(name);
        require(
            evidence.len() == required.len() && set(evidence) == required,
            format!("{name}: mandatory evidence changed"),
        )?;
    }
    let aggregate = field(jobs, "system-gates")?;
    let needs = strings(field(aggregate, "needs")?, "needs")?;
    require(
        needs.len() == RESULTS.len() && set(needs) == required_gate_jobs("G04_TECHNICAL"),
        "aggregate dependencies do not match mandatory jobs",
    )?;
    require(
        aggregate["if"]
            == concat!(
                "${{ always() && (github.event_name != 'pull_request' ",
                "|| !github.event.pull_request.draft) }}"
            ),
        "aggregate must run on failure for every non-draft qualification",
    )?;
    require(
        !truthy(aggregate.get("continue-on-error")),
        "aggregate may not ignore failures",
    )?;
    for name in required_gate_jobs("G04_TECHNICAL") {
        let job = field(jobs, &name)?;
        if name == "preflight" {
            require(
                job["if"]
                    == "github.event_name != 'pull_request' || !github.event.pull_request.draft",
                "preflight must run for every non-draft qualification",
            )?;
        } else {
            require(
                job["needs"] == "preflight",
                format!("{name}: mandatory preflight dependency missing"),
            )?;
        }
        require(
            !truthy(job.get("continue-on-error")),
            format!("{name}: ignored job failure"),
        )?;
        for step in sequence(field(job, "steps")?, "steps")? {
            require(
                !truthy(step.get("continue-on-error")),
                format!("{name}: ignored step failure"),
            )?;
        }
    }
    let env = field(aggregate, "env")?;
    require(
        names(env, "env")? == set(RESULTS.iter().map(|(key, _)| (*key).to_owned())),
        "result variable inventory changed",
    )?;
    let binding = Regex::new(r"\A\$\{\{\s*needs(?:\.([\w-]+)|\['([\w-]+)'\])\.result\s*\}\}\z")
        .expect("constant regex");
    for (key, job) in RESULTS {
        let value = string_field(env, key)?;
        let captures = binding
            .captures(value)
            .ok_or_else(|| format!("{key}: incorrect job result binding"))?;
        require(
            captures
                .get(1)
                .or_else(|| captures.get(2))
                .is_some_and(|m| m.as_str() == job),
            format!("{key}: incorrect job result binding"),
        )?;
    }
    let steps = sequence(field(aggregate, "steps")?, "steps")?;
    require(
        steps.len() == 1
            && !truthy(steps[0].get("if"))
            && !truthy(steps[0].get("continue-on-error")),
        "aggregate step must be unconditional",
    )?;
    let script = string_field(&steps[0], "run")?;
    let loop_pattern = Regex::new(r#"(?s)\A\s*for result in (.*?)\s*;\s*do\s+test "\$result" = success\s+done\s+echo '[^'\n]*'\s*\z"#).expect("constant regex");
    let captures = loop_pattern
        .captures(script)
        .ok_or("aggregate does not require successful jobs")?;
    let args = &captures[1];
    let variable = Regex::new(r#""\$([A-Z0-9_]+)""#).expect("constant regex");
    let variables: Vec<String> = variable
        .captures_iter(args)
        .map(|m| m[1].to_owned())
        .collect();
    require(
        variables.len() == RESULTS.len()
            && set(variables) == set(RESULTS.iter().map(|(key, _)| (*key).to_owned())),
        "aggregate loop omits or duplicates a mandatory result",
    )?;
    require(
        Regex::new(r#"\A(?:"\$[A-Z0-9_]+"\s*)+\z"#)
            .expect("constant regex")
            .is_match(args),
        "unexpected shell tokens in aggregate loop",
    )?;
    Ok(())
}

/// Run the ten adversarial mutations originally executed on every gate check.
pub fn gate_regressions(manifest: &Value, workflow: &Value) -> Check<()> {
    for index in 0..10 {
        let (mut m, mut w) = (manifest.clone(), workflow.clone());
        match index {
            0 => {
                sequence(field(&m, "external_dependencies")?, "external_dependencies")?;
                m["external_dependencies"]
                    .as_array_mut()
                    .ok_or("external dependencies not list")?
                    .remove(1);
            }
            1 => m["external_dependencies"][1]["state"] = "done".into(),
            2 => {
                m["gates"]["G03"]["evidence"]
                    .as_array_mut()
                    .ok_or("evidence not list")?
                    .pop();
            }
            3 => {
                w["jobs"]["system-gates"]["needs"]
                    .as_array_mut()
                    .ok_or("needs not list")?
                    .pop();
            }
            4 => w["jobs"]["verify"]["continue-on-error"] = true.into(),
            5 => w["jobs"]["verify"]["steps"][0]["continue-on-error"] = true.into(),
            6 => {
                w["jobs"]["system-gates"]["env"]["VERIFY_RESULT"] =
                    "${{ needs['restore-drill'].result }}".into()
            }
            7 => w["jobs"]["system-gates"]["if"] = "${{ success() }}".into(),
            8 | 9 => {
                let run = string(&w["jobs"]["system-gates"]["steps"][0]["run"], "run")?;
                let changed = if index == 8 {
                    run.replace(" \"$VERIFY_RESULT\"", "")
                        .replace("\"$VERIFY_RESULT\" ", "")
                } else {
                    run.replace("= success", "= success || true")
                };
                w["jobs"]["system-gates"]["steps"][0]["run"] = changed.into();
            }
            _ => unreachable!(),
        }
        require(
            validate_system_gates(&m, &w).is_err(),
            format!("negative gate regression accepted: {index}"),
        )?;
    }
    Ok(())
}

pub fn run_spec(root: &Path) -> Check<String> {
    let dsl_path = root.join("contracts/rule-dsl.schema.json");
    let summary = validate_spec_documents(
        &load_yaml(&root.join("agents/task-graph.yaml"))?,
        &load_yaml(&root.join("tests/requirements.yaml"))?,
        &load_yaml(&root.join("tests/acceptance.yaml"))?,
        &load_yaml(&root.join("contracts/openapi.yaml"))?,
        &load_json(&dsl_path)?,
        dsl_path.is_file(),
    )?;
    Ok(format!(
        "PASS static checks: {} tasks, {} topological levels, max ready set {}, {} module requirements, {} acceptance cases, {} API operations / {} paths; DSL validated schema syntax.\nNo code, runtime tests, full OpenAPI validator or business signoff performed.",
        summary.tasks,
        summary.levels,
        summary.max_ready,
        summary.requirements,
        summary.acceptance,
        summary.operations,
        summary.paths
    ))
}
pub fn run_http(root: &Path) -> Check<String> {
    let summary = validate_http_contract(&load_yaml(&root.join("contracts/openapi.yaml"))?)?;
    Ok(format!(
        "PASS: {} idempotent command contracts, {} aggregate version guards; no HTTP ETag conflation.\nPASS: metadata-only create intent, separate fenced upload grant and generation-bound finalize contract.",
        summary.commands, summary.versioned
    ))
}
pub fn run_tables(root: &Path) -> Check<String> {
    let mut migrations = Vec::new();
    for entry in fs::read_dir(root.join("migrations")).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().is_some_and(|ext| ext == "sql") {
            migrations.push((
                entry
                    .file_name()
                    .into_string()
                    .map_err(|_| "non-UTF8 migration filename")?,
                read_text(&path)?,
            ));
        }
    }
    migrations.sort_by(|a, b| a.0.cmp(&b.0));
    let summary = validate_table_registry(
        &load_json(&root.join("migrations/registry/table-ownership.json"))?,
        &read_text(&root.join("specs/001-financial-control/data-model.md"))?,
        &migrations,
    )?;
    Ok(format!(
        "PASS: {} unique SQLx migration versions.\nPASS: {} registered tables across 24 owners exactly match executable DDL; all {} logical spec entities covered.",
        summary.migrations, summary.tables, summary.entities
    ))
}
pub fn run_gates(root: &Path) -> Check<String> {
    let manifest = load_yaml(&root.join("tests/system/gates.yaml"))?;
    let workflow = load_yaml(&root.join(".github/workflows/foundation.yml"))?;
    validate_system_gates(&manifest, &workflow)?;
    gate_regressions(&manifest, &workflow)?;
    Ok("PASS: mandatory pilot gate wiring and ten fail-closed negative regressions".into())
}
pub fn cli(run: fn(&Path) -> Check<String>) -> std::process::ExitCode {
    let mut args = std::env::args_os().skip(1);
    let root = match args.next() {
        None => std::env::current_dir().map_err(|e| e.to_string()),
        Some(flag) if flag == "--root" => args
            .next()
            .map(PathBuf::from)
            .ok_or("--root requires a directory".into()),
        Some(flag) if flag == "--help" || flag == "-h" => {
            println!(
                "Usage: finance-validate-<check> [--root REPOSITORY]\nDefaults to the current working directory. Technical consistency only."
            );
            return std::process::ExitCode::SUCCESS;
        }
        Some(_) => Err("expected --root REPOSITORY".into()),
    };
    let result = root.and_then(|root| {
        require(args.next().is_none(), "unexpected extra argument")?;
        run(&root)
    });
    match result {
        Ok(message) => {
            println!("{message}");
            std::process::ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("FAIL: {message}");
            std::process::ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn repo() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
    }
    fn api() -> Value {
        load_yaml(&repo().join("contracts/openapi.yaml")).expect("repository OpenAPI")
    }
    fn gate_documents() -> (Value, Value) {
        (
            load_yaml(&repo().join("tests/system/gates.yaml")).expect("gate manifest"),
            load_yaml(&repo().join(".github/workflows/foundation.yml"))
                .expect("foundation workflow"),
        )
    }
    fn parameter(name: &str, location: &str, required: bool) -> Value {
        json!({"name": name, "in": location, "required": required})
    }
    fn assert_error<T: std::fmt::Debug>(result: Check<T>, message: &str) {
        let error = result.expect_err(message);
        assert!(
            error.contains(message),
            "expected {message:?}, got {error:?}"
        );
    }

    // These six tests are the one-for-one original Python parameter regressions.
    #[test]
    fn omitted_operation_parameters_are_allowed() {
        validate_operation_parameters("/health/ready", "get", &json!({}), &json!({})).unwrap();
    }
    #[test]
    fn path_item_parameters_are_inherited_by_operation() {
        let item = json!({"parameters":[parameter("item_id", "path", true)], "get":{}});
        validate_path_item_parameters("/items/{item_id}", &item).unwrap();
    }
    #[test]
    fn mutations_still_require_idempotency_key() {
        for method in MUTATING_METHODS {
            assert_error(
                validate_operation_parameters("/items", method, &json!({}), &json!({})),
                "Idempotency-Key",
            );
        }
    }
    #[test]
    fn query_parameter_cannot_satisfy_idempotency_header() {
        assert_error(
            validate_operation_parameters(
                "/items",
                "post",
                &json!({}),
                &json!({"parameters":[parameter("Idempotency-Key", "query", true)]}),
            ),
            "Idempotency-Key",
        );
    }
    #[test]
    fn required_header_is_accepted() {
        validate_operation_parameters(
            "/items",
            "post",
            &json!({}),
            &json!({"parameters":[parameter("Idempotency-Key", "header", true)]}),
        )
        .unwrap();
    }
    #[test]
    fn explicitly_idempotent_mutation_can_omit_key() {
        validate_operation_parameters(
            "/invitations/claim",
            "post",
            &json!({}),
            &json!({"operationId":"claimStaffInvitation", "x-idempotent":true}),
        )
        .unwrap();
    }
    #[test]
    fn operation_override_preserves_location_and_replaces_required_flag() {
        let parent = json!({"parameters":[parameter("Idempotency-Key", "header", true)]});
        let operation = json!({"parameters":[parameter("Idempotency-Key", "header", false)]});
        let merged = effective_parameters(&parent, &operation).unwrap();
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0]["required"], false);
        assert_error(
            validate_operation_parameters("/items", "post", &parent, &operation),
            "Idempotency-Key",
        );
        let operation = json!({"parameters":[parameter("Idempotency-Key", "query", true)]});
        assert_eq!(effective_parameters(&parent, &operation).unwrap().len(), 2);
        validate_operation_parameters("/items", "post", &parent, &operation).unwrap();
    }
    #[test]
    fn malformed_parameter_shapes_and_placeholder_mismatch_are_rejected() {
        for (parent, operation) in [
            (json!({"parameters":{}}), json!({})),
            (json!({}), json!({"parameters":null})),
            (json!({}), json!({"parameters":["bad"]})),
            (json!({}), json!({"parameters":[{"name":"id"}]})),
        ] {
            assert!(effective_parameters(&parent, &operation).is_err());
        }
        assert_error(
            validate_operation_parameters("/items/{id}", "get", &json!({}), &json!({})),
            "path placeholders",
        );
        assert_error(
            validate_operation_parameters(
                "/items",
                "get",
                &json!({}),
                &json!({"parameters":[parameter("id", "path", true)]}),
            ),
            "path placeholders",
        );
        assert!(validate_path_item_parameters("/items", &json!({"get":null})).is_err());
        validate_path_item_parameters(
            "/items",
            &json!({"summary":"metadata", "parameters":[], "get":{}}),
        )
        .unwrap();
        assert_error(
            validate_operation_parameters(
                "/items",
                "post",
                &json!({}),
                &json!({"x-idempotent":"true"}),
            ),
            "Idempotency-Key",
        );
    }
    #[test]
    fn repository_http_and_upload_contracts_are_checked() {
        let result = validate_http_contract(&api()).unwrap();
        assert!(result.commands > 0 && result.versioned > 0);
    }
    fn http_mutation(pointer: &str, replacement: Value) -> Check<HttpSummary> {
        let mut api = api();
        *api.pointer_mut(pointer).expect("mutation target exists") = replacement;
        validate_http_contract(&api)
    }
    #[test]
    fn http_idempotency_schema_mutations_are_rejected() {
        let original = api();
        let params = original["paths"]["/v1/dossiers"]["post"]["parameters"]
            .as_array()
            .unwrap();
        let index = params
            .iter()
            .position(|p| p["name"] == "Idempotency-Key")
            .unwrap();
        for (key, value) in [
            ("type", json!("integer")),
            ("minLength", json!(0)),
            ("maxLength", json!(129)),
            ("pattern", json!(".*")),
        ] {
            assert!(
                http_mutation(
                    &format!("/paths/~1v1~1dossiers/post/parameters/{index}/schema/{key}"),
                    value
                )
                .is_err(),
                "{key}"
            );
        }
        for (key, value) in [
            ("required", json!(false)),
            ("in", json!("query")),
            ("name", json!("idempotency-key")),
        ] {
            assert!(
                http_mutation(
                    &format!("/paths/~1v1~1dossiers/post/parameters/{index}/{key}"),
                    value
                )
                .is_err(),
                "{key}"
            );
        }
    }
    #[test]
    fn http_etag_version_guard_and_filter_regressions_are_rejected() {
        let mut document = api();
        document["paths"]["/v1/dossiers"]["get"]["parameters"]
            .as_array_mut()
            .unwrap()
            .push(parameter("If-Match", "header", true));
        assert_error(validate_http_contract(&document), "If-Match");
        let mut document = api();
        document["paths"]["/v1/dossiers"]["post"]["responses"]["201"]["headers"]["ETag"] =
            json!({"required":true});
        assert_error(validate_http_contract(&document), "ETag");
        let mut document = api();
        let params = document["paths"]["/v1/dossiers/{dossier_id}/documents"]["post"]["parameters"]
            .as_array_mut()
            .expect("versioned document command parameters");
        let version = params
            .iter_mut()
            .find(|p| p["name"] == "If-Finance-Version")
            .expect("version parameter");
        version["required"] = false.into();
        assert_error(validate_http_contract(&document), "If-Finance-Version");
        let mut document = api();
        document["paths"]["/v1/dossiers/{dossier_id}/documents"]["post"]["responses"]
            .as_object_mut()
            .unwrap()
            .remove("409");
        assert_error(validate_http_contract(&document), "version responses");
        let mut document = api();
        document["paths"]["/v1/dossiers/{dossier_id}"]["get"]["responses"]["200"]["headers"]["Finance-Version"]
            ["required"] = false.into();
        assert_error(validate_http_contract(&document), "aggregate read version");
        let mut document = api();
        document["paths"]["/v1/dossiers/{dossier_id}/documents"]["get"]["responses"]["200"]["headers"]
            ["Finance-Version"] = json!({"required":true});
        assert_error(validate_http_contract(&document), "child read");
        let mut document = api();
        document["paths"]["/v1/dossiers"]["get"]["parameters"]
            .as_array_mut()
            .unwrap()
            .retain(|p| p["name"] != "company_id");
        assert_error(validate_http_contract(&document), "filters");
    }
    #[test]
    fn upload_protocol_regressions_are_rejected() {
        let mut document = api();
        document["components"]["schemas"]["UploadIntent"]["properties"]["upload_url"] =
            json!({"type":"string"});
        assert_error(validate_http_contract(&document), "upload_url");
        assert!(
            http_mutation(
                "/components/schemas/UploadGrant/required",
                json!(["document_id", "upload_url"])
            )
            .is_err()
        );
        assert!(http_mutation("/paths/~1v1~1dossiers~1{dossier_id}~1documents~1{document_id}~1upload-grants/post/responses/201/content/application~1json/schema/$ref", json!("#/components/schemas/UploadIntent")).is_err());
        assert!(http_mutation("/paths/~1v1~1dossiers~1{dossier_id}~1documents~1{document_id}~1upload-grants/post/responses/409/description", json!("Conflict")).is_err());
        assert!(http_mutation("/paths/~1v1~1dossiers~1{dossier_id}~1documents~1{document_id}~1finalize/post/requestBody/content/application~1json/schema/required", json!(["sha256"])).is_err());
        let mut document = api();
        document["components"]["schemas"]["Document"]["properties"]["state"]["enum"]
            .as_array_mut()
            .unwrap()
            .retain(|v| v != "PENDING_UPLOAD");
        assert_error(validate_http_contract(&document), "PENDING_UPLOAD");
    }
    fn spec_documents() -> (Value, Value, Value, Value, Value) {
        (
            json!([{"id":"G00", "depends":[], "requirements":["R01"]}, {"id":"G01", "depends":["G00"], "requirements":[]}]),
            json!([{"id":"R01", "test":"AT01"}]),
            json!([{"id":"AT01", "requirement":"R01"}, {"id":"SYS01", "requirement":"SYSTEM"}]),
            json!({"paths":{"/health":{"get":{"operationId":"health"}}}, "components":{"schemas":{"Read":{"type":"object", "additionalProperties":false}}}}),
            json!({"$schema":"https://json-schema.org/draft/2020-12/schema", "type":"object"}),
        )
    }
    fn spec_check(documents: &(Value, Value, Value, Value, Value)) -> Check<SpecSummary> {
        validate_spec_documents(
            &documents.0,
            &documents.1,
            &documents.2,
            &documents.3,
            &documents.4,
            true,
        )
    }
    #[test]
    fn task_graph_topology_and_requirement_links_have_positive_and_negative_coverage() {
        let documents = spec_documents();
        let summary = spec_check(&documents).unwrap();
        assert_eq!(summary.levels, 2);
        assert_eq!(summary.max_ready, 1);
        for index in 0..10 {
            let mut changed = spec_documents();
            match index {
                0 => changed.0[1]["id"] = "G00".into(),
                1 => changed.0[1]["depends"] = json!(["UNKNOWN"]),
                2 => changed.0[1]["depends"] = json!(["G01"]),
                3 => changed.0[0]["depends"] = json!(["G01"]),
                4 => {
                    let duplicate = changed.1[0].clone();
                    changed.1.as_array_mut().unwrap().push(duplicate);
                }
                5 => changed.2[1]["id"] = "AT01".into(),
                6 => changed.1[0]["test"] = "UNKNOWN".into(),
                7 => changed.0[0]["requirements"] = json!(["UNKNOWN"]),
                8 => changed.0[0]["requirements"] = json!([]),
                9 => changed.2[0]["requirement"] = "UNKNOWN".into(),
                _ => unreachable!(),
            }
            assert!(
                spec_check(&changed).is_err(),
                "graph/requirement mutation {index}"
            );
        }
    }
    #[test]
    fn spec_api_reference_closed_schema_and_dsl_syntax_regressions_are_rejected() {
        for index in 0..7 {
            let mut changed = spec_documents();
            match index {
                0 => changed.3["paths"]["/other"] = json!({"get":{"operationId":"health"}}),
                1 => {
                    changed.3["components"]["schemas"]["Read"]["additionalProperties"] = true.into()
                }
                2 => {
                    changed.3["components"]["schemas"]["Read"]["$ref"] =
                        "https://external.invalid/schema".into()
                }
                3 => {
                    changed.3["components"]["schemas"]["Read"]["$ref"] =
                        "#/components/schemas/Missing".into()
                }
                4 => changed.4["type"] = "invalid_type".into(),
                5 => changed.4["required"] = true.into(),
                6 => changed.4["properties"] = json!({"field":{"minimum":"not-a-number"}}),
                _ => unreachable!(),
            }
            assert!(spec_check(&changed).is_err(), "API/schema mutation {index}");
        }
        let mut documents = spec_documents();
        documents.3["components"]["schemas"]["Read"]["$ref"] = "./rule-dsl.schema.json".into();
        spec_check(&documents).unwrap();
        assert!(
            validate_spec_documents(
                &documents.0,
                &documents.1,
                &documents.2,
                &documents.3,
                &documents.4,
                false
            )
            .is_err()
        );
    }
    #[test]
    fn repository_spec_graph_and_dsl_meta_schema_are_checked() {
        run_spec(&repo()).unwrap();
    }

    fn table_documents() -> (Value, String, Vec<(String, String)>) {
        let mut groups: Vec<Value> = (1..=24).map(|i| json!({"owner":format!("A{i:02}"), "tables":[format!("table_{i}")], "invariants":"scoped"})).collect();
        groups[0]["tables"]
            .as_array_mut()
            .unwrap()
            .extend([json!("upload_intent"), json!("upload_grant")]);
        use std::fmt::Write as _;
        let mut sql = String::new();
        for i in 1..=24 {
            writeln!(sql, "CREATE TABLE finance.table_{i} (id integer);").expect("write to string");
        }
        sql.push_str("CREATE TABLE finance.upload_intent (id integer);\nCREATE TABLE finance.upload_grant (id integer);\n");
        (
            json!({"status":"TECHNICAL_DRAFT", "groups":groups, "migration_baseline":"0001"}),
            "| Entity | Fields |\n|---|---|\n| table_1 / table_2 | fields |\n".into(),
            vec![("0001_foundation.sql".into(), sql)],
        )
    }
    #[test]
    fn table_registry_covers_owners_entities_uploads_and_exact_ddl() {
        let (registry, spec, migrations) = table_documents();
        assert_eq!(
            validate_table_registry(&registry, &spec, &migrations).unwrap(),
            TableSummary {
                migrations: 1,
                tables: 26,
                entities: 2
            }
        );
        for index in 0..11 {
            let (mut registry, mut spec, mut migrations) = table_documents();
            match index {
                0 => registry["status"] = "APPROVED".into(),
                1 => {
                    registry["groups"].as_array_mut().unwrap().pop();
                }
                2 => registry["groups"][0]["owner"] = "A25".into(),
                3 => registry["groups"][1]["tables"] = json!(["table_1"]),
                4 => registry["groups"][0]["tables"][0] = "Bad-Name".into(),
                5 => spec.push_str("| missing_table | fields |\n"),
                6 => registry["groups"][0]["tables"]
                    .as_array_mut()
                    .unwrap()
                    .retain(|v| v != "upload_grant"),
                7 => registry["groups"][0]["invariants"] = "".into(),
                8 => registry["migration_baseline"] = "0099".into(),
                9 => {
                    migrations[0].1 = migrations[0].1.replace(
                        "CREATE TABLE finance.table_1 ",
                        "CREATE TABLE finance.unregistered ",
                    )
                }
                10 => migrations.push(("invalid.sql".into(), String::new())),
                _ => unreachable!(),
            }
            assert!(
                validate_table_registry(&registry, &spec, &migrations).is_err(),
                "registry mutation {index}"
            );
        }
    }
    #[test]
    fn sqlx_numeric_versions_reject_leading_zero_collisions_and_preserve_large_values() {
        let (registry, spec, mut migrations) = table_documents();
        migrations.push(("1_alias.sql".into(), String::new()));
        assert_error(
            validate_table_registry(&registry, &spec, &migrations),
            "duplicate migration version 1",
        );
        migrations.pop();
        migrations.push((
            "999999999999999999999999999999999999999999999999_new.sql".into(),
            String::new(),
        ));
        assert_eq!(
            validate_table_registry(&registry, &spec, &migrations)
                .unwrap()
                .migrations,
            2
        );
    }
    #[test]
    fn repository_registry_matches_actual_migrations() {
        run_tables(&repo()).unwrap();
    }
    #[test]
    fn repository_gate_wiring_and_all_ten_original_adversarial_regressions() {
        let (manifest, workflow) = gate_documents();
        validate_system_gates(&manifest, &workflow).unwrap();
        gate_regressions(&manifest, &workflow).unwrap();
    }
    #[test]
    fn system_gate_rejects_duplicate_unknown_or_premature_evidence() {
        for index in 0..9 {
            let (mut manifest, mut workflow) = gate_documents();
            match index {
                0 => manifest["version"] = 2.into(),
                1 => manifest["gates"]["G04"] = json!({"kind":"technical"}),
                2 => manifest["gates"]["G02"]["kind"] = "business".into(),
                3 => manifest["gates"]["G02"]["evidence"] = json!(["verify", "verify"]),
                4 => manifest["gates"]["G02"]["evidence"] = json!(["unknown-job"]),
                5 => manifest["gates"]["G02"]["proves"] = json!([]),
                6 => {
                    let item = manifest["external_dependencies"][0].clone();
                    manifest["external_dependencies"]
                        .as_array_mut()
                        .unwrap()
                        .push(item);
                }
                7 => manifest["external_dependencies"][0]["evidence"] = "".into(),
                8 => workflow["jobs"]["system-gates"]["continue-on-error"] = true.into(),
                _ => unreachable!(),
            }
            assert!(
                validate_system_gates(&manifest, &workflow).is_err(),
                "gate mutation {index}"
            );
        }
    }
    #[test]
    fn preflight_is_mandatory_on_every_qualification() {
        let (manifest, mut workflow) = gate_documents();
        workflow["jobs"]["verify"]["needs"] = json!([]);
        assert!(validate_system_gates(&manifest, &workflow).is_err());
        let (manifest, mut workflow) = gate_documents();
        workflow["jobs"]["preflight"]["if"] = "${{ false }}".into();
        assert!(validate_system_gates(&manifest, &workflow).is_err());
        let (manifest, mut workflow) = gate_documents();
        workflow["jobs"]["system-gates"]["env"]["PREFLIGHT_RESULT"] =
            "${{ needs.verify.result }}".into();
        assert!(validate_system_gates(&manifest, &workflow).is_err());
    }
    #[test]
    fn system_gate_requires_exact_bindings_unconditional_steps_and_shell_grammar() {
        for index in 0..9 {
            let (manifest, mut workflow) = gate_documents();
            match index {
                0 => {
                    workflow["jobs"]["system-gates"]["env"]["EXTRA_RESULT"] =
                        "${{ needs.verify.result }}".into()
                }
                1 => {
                    workflow["jobs"]["system-gates"]["env"]["VERIFY_RESULT"] =
                        "${{ needs.verify.result }} || true".into()
                }
                2 => workflow["jobs"]["system-gates"]["steps"][0]["if"] = "${{ success() }}".into(),
                3 => {
                    workflow["jobs"]["system-gates"]["steps"][0]["continue-on-error"] = true.into()
                }
                4 => {
                    let step = workflow["jobs"]["system-gates"]["steps"][0].clone();
                    workflow["jobs"]["system-gates"]["steps"]
                        .as_array_mut()
                        .unwrap()
                        .push(step);
                }
                5..=8 => {
                    let script = workflow["jobs"]["system-gates"]["steps"][0]["run"]
                        .as_str()
                        .unwrap();
                    let script = match index {
                        5 => script.replace(
                            "\"$VERIFY_RESULT\"",
                            "\"$VERIFY_RESULT\" \"$VERIFY_RESULT\"",
                        ),
                        6 => script.replace("\"$VERIFY_RESULT\"", "\"$VERIFY_RESULT\" $(true)"),
                        7 => script.replace("= success", "= success || true"),
                        _ => format!("{script}\ntrue\n"),
                    };
                    workflow["jobs"]["system-gates"]["steps"][0]["run"] = script.into();
                }
                _ => unreachable!(),
            }
            assert!(
                validate_system_gates(&manifest, &workflow).is_err(),
                "aggregate mutation {index}"
            );
        }
        let (manifest, mut workflow) = gate_documents();
        workflow["jobs"]["system-gates"]["env"]["VERIFY_RESULT"] =
            "${{ needs.verify.result }}".into();
        validate_system_gates(&manifest, &workflow).unwrap();
    }
    #[test]
    fn yaml_aliases_and_numeric_response_keys_are_preserved_without_executable_tags() {
        let source = "base: &base [G00]\ndepends: *base\nresponses:\n  200: {description: OK}\n";
        let value = yaml_json(serde_yaml::from_str(source).unwrap()).unwrap();
        assert_eq!(value["depends"], json!(["G00"]));
        assert_eq!(value["responses"]["200"]["description"], "OK");
        let tagged: serde_yaml::Value = serde_yaml::from_str("value: !custom payload").unwrap();
        assert_error(yaml_json(tagged), "tagged YAML");
        assert!(serde_yaml::from_str::<serde_yaml::Value>("value: one\nvalue: two\n").is_err());
    }
}
