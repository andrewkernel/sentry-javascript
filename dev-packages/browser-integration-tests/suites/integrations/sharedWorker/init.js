import * as Sentry from '@sentry/browser';

const dsn = new URL('/1', self.location.href);
dsn.username = 'public';

Sentry.init({
  dsn: dsn.href,
  initialScope: { tags: { execution_context: 'shared-worker' } },
  sendClientReports: false,
});

const workerId = self.crypto.randomUUID();

self.addEventListener('connect', ({ ports: [port] }) => {
  port.onmessage = ({ data }) => {
    if (data === 'throw') {
      throw new Error('Shared worker uncaught error');
    }

    if (data === 'reject') {
      void Promise.reject(new Error('Shared worker unhandled rejection'));
      return;
    }

    if (data === 'flush') {
      void Sentry.flush(2000).then(flushed => port.postMessage(flushed ? 'flushed' : 'flush timed out'));
      return;
    }

    port.postMessage(data);
  };
  port.postMessage(workerId);
});
