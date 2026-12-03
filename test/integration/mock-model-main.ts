// Entry point of `npm run mock-model`: the mock model on a fixed port for GUI checks.
import { startMockModelServer } from './mock-model-server.ts';

const port = Number(process.env.MOCK_MODEL_PORT || process.argv[2] || 18765);
const server = await startMockModelServer({ port });
console.log(server.url);
process.on('SIGINT', () => void server.close().then(() => process.exit(0)));
process.on('SIGTERM', () => void server.close().then(() => process.exit(0)));
