import { createConfig, lint } from '@redocly/openapi-core';
import { fileURLToPath } from 'node:url';
const config = await createConfig({rules:{struct:'error','no-unresolved-refs':'error'}});
const ref = fileURLToPath(new URL('../../../contracts/openapi.yaml', import.meta.url));
const problems = await lint({ref,config});
for (const p of problems) console.error(p.ruleId + ': ' + p.message);
if (problems.some(p => p.severity === 'error')) process.exitCode=1;
else console.log('PASS independent OpenAPI structural and reference validation');
