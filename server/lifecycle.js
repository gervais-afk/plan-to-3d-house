// Arrêt propre : plus de nouvelle connexion, les réponses en cours se terminent, puis le processus s'arrête.
const { log } = require('./log');

function createShutdown(server, { exit = code => process.exit(code), graceMs = 10000 } = {}) {
  let stopping = false;
  return signal => {
    if (stopping) return exit(1); // second signal : arrêt immédiat
    stopping = true;
    log('info', 'shutdown', { signal });
    server.close(() => exit(0));
    // Une connexion conservée par le navigateur devient libre après sa dernière réponse : on repasse régulièrement.
    server.closeIdleConnections();
    setInterval(() => server.closeIdleConnections(), 100).unref();
    setTimeout(() => { log('warn', 'shutdown-timeout'); server.closeAllConnections(); }, graceMs).unref();
  };
}

function handleSignals(server) {
  const shutdown = createShutdown(server);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => shutdown(signal));
}

module.exports = { createShutdown, handleSignals };
