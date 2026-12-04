import 'dotenv/config';
import {
  MissingCloudinaryConfigError,
  runRecipeImageRepair,
} from '../services/recipe-image-repair.service.js';

function parseCliArgs(argv: string[]): { dryRun: boolean; limit: number } {
  const apply = argv.includes('--apply');
  let limit = 200;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--limit=')) {
      const parsed = Number(arg.slice('--limit='.length));
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = parsed;
      }
    } else if (arg === '--limit' && i + 1 < argv.length) {
      const parsed = Number(argv[i + 1]);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = parsed;
      }
    }
  }

  return { dryRun: !apply, limit };
}

async function main() {
  const { dryRun, limit } = parseCliArgs(process.argv.slice(2));
  try {
    const report = await runRecipeImageRepair({ dryRun, limit });
    console.log(JSON.stringify(report, null, 2));
  } catch (err: any) {
    if (err instanceof MissingCloudinaryConfigError) {
      console.error(`[repair-recipe-images] ${err.message}`);
    } else {
      console.error('[repair-recipe-images] Fatal error:', err?.message || err);
    }
    process.exit(1);
  }
}

main();
