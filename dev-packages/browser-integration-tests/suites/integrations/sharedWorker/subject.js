import * as Sentry from '@sentry/browser';

const dsn = new URL('/2', window.location.href);
dsn.username = 'public';

Sentry.init({
  dsn: dsn.href,
  autoSessionTracking: false,
  initialScope: { tags: { execution_context: 'page' } },
  sendClientReports: false,
});

const worker = new SharedWorker('/worker.js');
const output = document.querySelector('output');

const workerId = await new Promise(resolve => {
  worker.port.addEventListener('message', ({ data }) => resolve(data), { once: true });
  worker.port.start();
});

output.dataset.workerId = workerId;
worker.port.addEventListener('message', ({ data }) => {
  output.textContent = data;
});

document.addEventListener('click', ({ target }) => {
  if (target instanceof HTMLButtonElement) {
    worker.port.postMessage(target.value);
  }
});
