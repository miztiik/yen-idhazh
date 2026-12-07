/** Which published settings label the extraction cap and known feeds? */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './payload';

interface SummaryInputSettings {
	capWords: number;
	capTokens: number;
	feedNames: Record<string, string>;
}

let held: SummaryInputSettings | undefined;

export function summaryInputSettings(): SummaryInputSettings {
	if (held !== undefined) return held;
	const localPython = [join(REPO_ROOT, '.venv', 'Scripts', 'python.exe'), join(REPO_ROOT, '.venv', 'bin', 'python')]
		.find((path) => existsSync(path));
	const result = execFileSync(process.env.IDHAZH_PYTHON ?? localPython ?? 'python', ['-c', [
		'import json',
		'from pathlib import Path',
		'from idhazh.config import load_app',
		'from idhazh.contracts.sources import Sources',
		'from idhazh.extract import words_at_token_cap',
		'root = Path("config")',
		'cap = load_app(root).extract.truncation_cap_tokens',
		'feeds = Sources.model_validate_json((root / "sources.json").read_bytes()).known_feeds()',
		'print(json.dumps(dict(capWords=words_at_token_cap(cap), capTokens=cap, feedNames={feed.id: feed.title for feed in feeds})))'
	].join('\n')], { cwd: REPO_ROOT, encoding: 'utf8', env: { ...process.env, PYTHONPATH: join(REPO_ROOT, 'backend') } });
	held = JSON.parse(result) as SummaryInputSettings;
	return held;
}
