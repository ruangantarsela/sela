self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = {};
    try {
      payload = event.data ? event.data.json() : {};
    } catch (_) {
      payload = { body: event.data ? event.data.text() : '' };
    }

    const windows = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });

    // Avoid duplicate alerts while a Sela tab is already in the foreground.
    if (windows.some(client => client.focused)) return;

    await self.registration.showNotification(payload.title || 'sela', {
      body: payload.body || 'kamu menemukan teman ngobrol baru.',
      tag: payload.tag || 'sela-match',
      renotify: false,
      data: { url: payload.url || '/?open-match=1' }
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/?open-match=1', self.location.origin).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({
      type: 'window',
      includeUncontrolled: true
    });

    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.navigate(target);
        return client.focus();
      }
    }

    return self.clients.openWindow(target);
  })());
});
