import { expect } from '@playwright/test';
import type { Event } from '@sentry/core';
import { parseEnvelope } from '@sentry/core';
import { readFile } from 'fs/promises';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { join } from 'path';
import { sentryTest } from '../../../utils/fixtures';

const html = `<!doctype html>
<output></output>
<button value="hello">Echo</button>
<button value="throw">Throw</button>
<button value="reject">Reject</button>
<button value="flush">Flush</button>
<script defer src="/subject.js"></script>`;

sentryTest(
  'Reports each shared worker error once across tabs @firefox',
  async ({ browserName, context, getLocalTestUrl, page }) => {
    const bundle = process.env.PW_BUNDLE;
    sentryTest.skip(bundle != null && bundle !== 'esm' && bundle !== 'cjs', 'Uses a bundled worker entry point');

    const dir = await getLocalTestUrl({ testDir: __dirname, skipRouteHandler: true });
    const [worker, subject] = await Promise.all([
      readFile(join(dir, 'init.bundle.js')),
      readFile(join(dir, 'subject.bundle.js')),
    ]);
    const events: Event[] = [];
    // Worker requests cannot be intercepted reliably through Playwright page routes.
    const server = createServer((request, response) => {
      const path = request.url?.split('?')[0];
      if (path === '/') {
        response.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
      } else if (path === '/worker.js' || path === '/subject.js') {
        response
          .writeHead(200, { 'Content-Type': 'application/javascript' })
          .end(path === '/worker.js' ? worker : subject);
      } else if (path === '/api/1/envelope/' || path === '/api/2/envelope/') {
        request.setEncoding('utf8');
        let body = '';
        request.on('data', chunk => {
          body += chunk;
        });
        request.on('end', () => {
          const [, items] = parseEnvelope(body);
          for (const [header, payload] of items) {
            if (header.type === 'event') {
              events.push(payload as Event);
            }
          }
          response.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
        });
      } else {
        response.writeHead(404).end();
      }
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    const secondTab = await context.newPage();

    try {
      await page.goto(url);
      await secondTab.goto(url);
      const firstOutput = page.locator('output');
      const secondOutput = secondTab.locator('output');
      await expect(firstOutput).toHaveAttribute('data-worker-id', /.+/);
      await expect(secondOutput).toHaveAttribute('data-worker-id', /.+/);
      expect(await secondOutput.getAttribute('data-worker-id')).toBe(await firstOutput.getAttribute('data-worker-id'));

      await secondTab.getByRole('button', { name: 'Echo' }).click();
      await expect(secondOutput).toHaveText('hello');
      await secondTab.getByRole('button', { name: 'Throw' }).click();
      await expect.poll(() => events.length).toBe(1);

      // WebKit may reset the worker on tab closure, even with another client connected.
      // https://bugs.webkit.org/show_bug.cgi?id=318873
      if (browserName !== 'webkit') {
        await page.close();
      }
      await secondTab.getByRole('button', { name: 'Reject' }).click();
      await expect.poll(() => events.length).toBe(2);
      await secondTab.getByRole('button', { name: 'Flush' }).click();
      await expect(secondOutput).toHaveText('flushed');

      expect(events.map(event => event.exception?.values?.[0]?.value)).toEqual([
        'Shared worker uncaught error',
        'Shared worker unhandled rejection',
      ]);
      expect(events.map(event => event.tags?.execution_context)).toEqual(['shared-worker', 'shared-worker']);
    } finally {
      await secondTab.close();
      server.close();
    }
  },
);
