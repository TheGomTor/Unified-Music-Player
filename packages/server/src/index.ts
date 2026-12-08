import { loadConfig } from './config';
import { buildApp, createContext } from './app';

const config = loadConfig();
const ctx = createContext(config);
const app = await buildApp(config, ctx, { logger: true });

await app.listen({ port: config.port, host: config.host });
app.log.info(`Music dir: ${config.musicDir}`);
app.log.info(`Providers: ${ctx.providers.all().map((p) => p.id).join(', ')}`);

if (config.scanOnStart) {
  ctx.service.refreshAll().then((results) => {
    for (const r of results) app.log.info({ refresh: r }, `refreshed ${r.providerId}: ${r.total} tracks (${r.errors.length} errors)`);
  });
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => { await app.close(); ctx.db.close(); process.exit(0); });
}
