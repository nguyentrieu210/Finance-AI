from pathlib import Path
import yaml
import re
from copy import deepcopy

root = Path(__file__).resolve().parents[1]
manifest = yaml.safe_load((root / "tests/system/gates.yaml").read_text())
workflow = yaml.safe_load((root / ".github/workflows/foundation.yml").read_text())
jobs = set(workflow["jobs"])
assert manifest["version"] == 1
required = {"G02", "G03", "G04_TECHNICAL"}
assert set(manifest["gates"]) == required
for name, gate in manifest["gates"].items():
    assert gate["kind"] == "technical"
    evidence = gate["evidence"]
    assert evidence and len(evidence) == len(set(evidence))
    missing = set(evidence) - jobs
    assert not missing, f"{name}: unknown workflow jobs {sorted(missing)}"
    assert gate.get("proves"), f"{name}: no proof declaration"
assert "G04_TECHNICAL" in manifest["gates"]
assert "G04" not in manifest["gates"], "full G04 must not be claimed without external evidence"
# Gate coverage must match the actual result dependencies, not just known job names.
RESULTS = {
    "VERIFY_RESULT": "verify",
    "RESTORE_RESULT": "restore-drill",
    "S3_RESULT": "s3-capability",
    "OCR_RESULT": "ocr-vietnamese-baseline",
    "PDF_RESULT": "pdf-renderer",
    "PADDLE_RESULT": "paddle-ocr",
    "QUALITY_RESULT": "ocr-quality",
    "OFFICE_RESULT": "office-export",
    "PADDLE_V3_RESULT": "paddle-ocr-v3-candidate",
}
REQUIRED = {
    "G02": {"verify"},
    "G03": set(RESULTS.values()) - {"restore-drill", "paddle-ocr-v3-candidate"},
    "G04_TECHNICAL": set(RESULTS.values()),
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def validate_wiring(manifest, workflow):
    jobs = workflow["jobs"]
    external = manifest["external_dependencies"]
    by_id = {item["id"]: item for item in external}
    require(len(by_id) == len(external), "duplicate external dependency")
    for gate, ids in {
        "G04": ("CORPUS", "FINANCE_SIGNOFF", "SECURITY_SIGNOFF", "STAGING_CAPACITY", "RECOVERY_TARGETS"),
        "G05": ("X01", "X02", "X03"),
    }.items():
        for key in ids:
            item = by_id.get(key, {})
            require(item.get("state") == "blocked" and item.get("required_for") == gate
                    and bool(item.get("evidence")), f"{key}: missing release blocker")
    for name, required in REQUIRED.items():
        evidence = manifest["gates"][name]["evidence"]
        require(len(evidence) == len(required) and set(evidence) == required,
                f"{name}: mandatory evidence changed")
    aggregate = jobs["system-gates"]
    needs = aggregate["needs"]
    require(len(needs) == len(RESULTS) and set(needs) == REQUIRED["G04_TECHNICAL"],
            "aggregate dependencies do not match mandatory jobs")
    require(aggregate.get("if") == "${{ always() }}", "aggregate must run on failure")
    require(not aggregate.get("continue-on-error"), "aggregate may not ignore failures")
    for name in REQUIRED["G04_TECHNICAL"]:
        require(not jobs[name].get("continue-on-error"), f"{name}: ignored job failure")
        for step in jobs[name]["steps"]:
            require(not step.get("continue-on-error"), f"{name}: ignored step failure")
    env = aggregate["env"]
    require(set(env) == set(RESULTS), "result variable inventory changed")
    for key, name in RESULTS.items():
        match = re.fullmatch(r"\$\{\{\s*needs(?:\.([\w-]+)|\['([\w-]+)'\])\.result\s*\}\}", env[key])
        require(match is not None and (match[1] or match[2]) == name,
                f"{key}: incorrect job result binding")
    steps = aggregate["steps"]
    require(len(steps) == 1 and not steps[0].get("if")
            and not steps[0].get("continue-on-error"), "aggregate step must be unconditional")
    script = steps[0]["run"]
    match = re.fullmatch(r'\s*for result in (.*?)\s*;\s*do\s+test "\$result" = success\s+done\s+echo \'[^\'\n]*\'\s*', script, re.S)
    require(match is not None, "aggregate does not require successful jobs")
    variables = re.findall(r'"\$([A-Z0-9_]+)"', match[1])
    require(len(variables) == len(RESULTS) and set(variables) == set(RESULTS),
            "aggregate loop omits or duplicates a mandatory result")
    require(re.fullmatch(r'(?:"\$[A-Z0-9_]+"\s*)+', match[1]) is not None,
            "unexpected shell tokens in aggregate loop")


def regression():
    def rejected(label, mutate):
        m, w = deepcopy(manifest), deepcopy(workflow)
        mutate(m, w)
        try:
            validate_wiring(m, w)
        except ValueError:
            return
        raise RuntimeError(f"negative gate regression accepted: {label}")

    rejected("removed signoff", lambda m, w: m["external_dependencies"].pop(1))
    rejected("premature signoff", lambda m, w: m["external_dependencies"][1].update({"state": "done"}))
    rejected("omitted evidence", lambda m, w: m["gates"]["G03"]["evidence"].pop())
    rejected("omitted dependency", lambda m, w: w["jobs"]["system-gates"]["needs"].pop())
    rejected("ignored job failure", lambda m, w: w["jobs"]["verify"].update({"continue-on-error": True}))
    rejected("ignored step failure", lambda m, w: w["jobs"]["verify"]["steps"][0].update({"continue-on-error": True}))
    rejected("wrong binding", lambda m, w: w["jobs"]["system-gates"]["env"].update({"VERIFY_RESULT": "${{ needs['restore-drill'].result }}"}))
    rejected("skipped aggregate", lambda m, w: w["jobs"]["system-gates"].update({"if": "${{ success() }}"}))
    rejected("unchecked result", lambda m, w: w["jobs"]["system-gates"]["steps"][0].update(
        {"run": w["jobs"]["system-gates"]["steps"][0]["run"].replace(' "$VERIFY_RESULT"', "").replace('"$VERIFY_RESULT" ', "")}))
    rejected("masked failure", lambda m, w: w["jobs"]["system-gates"]["steps"][0].update(
        {"run": w["jobs"]["system-gates"]["steps"][0]["run"].replace("= success", "= success || true")}))


validate_wiring(manifest, workflow)
regression()
print("PASS: mandatory pilot gate wiring and ten fail-closed negative regressions")
