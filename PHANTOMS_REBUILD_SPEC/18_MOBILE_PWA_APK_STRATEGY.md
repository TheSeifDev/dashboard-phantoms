# Mobile, PWA, and APK Strategy

- Treat responsive web as the primary product surface.
- Keep Capacitor as a thin shell around the stable web build.
- Do not duplicate business logic in native code.
- Verify Android package, signing, minimum SDK, architecture, and installability on real Samsung devices.
- Push permissions and notification behavior must be tested separately on web, PWA, and APK.
- Every critical member flow must work on a narrow viewport without horizontal overflow.
