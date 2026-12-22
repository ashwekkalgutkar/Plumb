import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseRulebookYaml } from '@/lib/rulebookConfig';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const source = await readFile(
    path.join(process.cwd(), 'skills', 'squat', 'rules.yaml'),
    'utf8'
  );
  return Response.json(parseRulebookYaml(source));
}
