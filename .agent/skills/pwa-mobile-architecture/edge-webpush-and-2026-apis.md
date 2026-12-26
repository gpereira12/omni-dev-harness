# 🔔 Edge Web Push (RFC 8291/8292 + Declarative 8030) & Modern 2026 PWA APIs

Referência canônica complementar à skill `pwa-mobile-architecture` para aplicações PWA hospedadas em **Cloudflare Workers + Static Assets + D1** ou Edge Runtimes sem `node:crypto`.

---

## 1. Edge Web Push Zero-Dependency (`crypto.subtle`)

Em runtimes V8 Edge (Cloudflare Workers), evite pacotes Node pesados (`web-push`) que exigem polyfills de `Buffer`/`crypto`. Utilize exclusivamente a **Web Crypto API (`crypto.subtle`)**:
- **VAPID (RFC 8292)**: Assinatura JWT `ES256` (`ECDSA` sobre curva `P-256` com `SHA-256`) no header `Authorization: vapid t=<jwt>, k=<publicKeyBase64Url>`.
- **Payload Encryption (RFC 8291 `aes128gcm`)**: ECDH efêmero `P-256` contra a chave `p256dh` do cliente + HKDF-SHA256 com o segredo `auth` (16 bytes) e `salt` aleatório (16 bytes), cifrado via `AES-GCM` (128 bits) com record header binário de 86 bytes (`salt[16] || rs[4] || idlen[1] || as_pub[65]`).
- **Higiene de Subscriptions**: Caso o Push Service retorne HTTP `404` ou `410 Gone`, remova imediatamente o `endpoint` da tabela D1/Postgres.

## 2. Envelope Dual: Declarative Web Push (RFC 8030 / Safari 18.4+) + Service Worker

Para suportar tanto o **Declarative Web Push** (Safari/iOS 18.4–26+, que exibe notificações e atualiza badge sem acordar JS pesado) quanto Service Workers clássicos (Android/Chromium/Desktop), envie o envelope JSON híbrido:

```json
{
  "web_push": 8030,
  "notification": {
    "title": "🥋 Dojo 11h40 (5m)",
    "body": "Toque para iniciar o Timer!",
    "navigate": "https://app.example.com/?pulse=afternoon&timer=5",
    "tag": "dojo-afternoon",
    "app_badge": 1
  },
  "title": "🥋 Dojo 11h40 (5m)",
  "body": "Toque para iniciar o Timer!",
  "url": "/?pulse=afternoon&timer=5",
  "tag": "dojo-afternoon",
  "badgeCount": 1
}
```

### Regra de Permissão no iOS (Standalone Gate)
- O iOS Safari **só** expõe `PushManager` quando o PWA está instalado na Tela de Início (`display-mode: standalone` ou `navigator.standalone === true`).
- `Notification.requestPermission()` e `pushManager.subscribe()` **DEVEM** ser invocados dentro de um handler direto de clique/toque do usuário (`@click`). Se o usuário estiver em aba comum do Safari no iOS, exiba instrução contextual: *"Toque em Compartilhar ⬆️ → Adicionar à Tela de Início"*.

---

## 3. Screen Wake Lock API (Timers, Gravação de Voz & Sessões Ativas)

Evite que a tela do celular apague durante contadores regressivos, gravação de áudio (Whisper/WebRTC) ou leitura guiada, liberando o lock ao pausar e readquirindo ao retornar à aba:

```typescript
let wakeLock: WakeLockSentinel | null = null;

export async function setScreenWakeLock(active: boolean): Promise<void> {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
  try {
    if (active && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } else if (!active && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {
    // Modo Economia de Energia ou aba em background pode recusar silenciosamente
  }
}
```

---

## 4. App Badging API & Storage Persistence

- **App Badging**:
  - Ao receber `push` no Service Worker (ou carregar pendências do dia): `navigator.setAppBadge?.(dueCount)`.
  - Ao clicar na notificação (`notificationclick`) ou concluir a revisão do dia (`dueCount === 0`): `navigator.clearAppBadge?.()`.
- **Storage Persistence**:
  - Em ` standalone`, chame `navigator.storage?.persist?.()` uma vez após o boot para proteger o Cache Storage e IndexedDB contra limpeza automática do sistema operacional.
