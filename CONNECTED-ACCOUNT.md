# Pay Money account in CryptoWallet

CryptoWallet's Continue with Pay Money button starts an authorization-code flow with PKCE S256. The user signs in and explicitly connects on www.manny-pay.com. Only a short-lived, single-use code returns to the fixed CryptoWallet callback. Access grants are private, revocable and bound to the Pay Money session. CryptoWallet stores its grant in a sealed HttpOnly Secure host-only cookie; the browser UI never receives an access token or Pay Money PIN.

The connected account has the PAYMONEY realm and the original Pay Money wallet ID. Matching emails never merge users. Native CryptoWallet login, Supabase sessions and wallet keys remain independent. On this device, Pay Money trading keys use a separate account-specific encrypted slot and support encrypted backup/recovery without overwriting native wallets.

PHP account balance, holds and final buy/sell settlement are authoritative in the Pay Money database. A buy reserves PHP and waits for an exact owner-signed inventory transfer. A sell reserves funded treasury PHP and waits for the customer's exact crypto transfer. The same database transaction commits verified settlement and PHP credit. Ambiguous submitted transfers remain held for inquiry rather than being submitted twice. Browser charts, balance fields and reported hashes do not create credits.

Deployment order:

1. Apply the additive connected-account migration only to the verified Pay Money project.
2. Build/stage both releases with their existing matching private execution credentials.
3. Promote authenticated Pay Money wallet routes, then apply the separate private-balance cutover. That cutover preserves existing balance/history/session values, derives the same hash for legacy stored PINs, and inserts a zero-balance internal treasury without login credentials.
4. Promote CryptoWallet and verify fixed-origin redirects, unauthenticated denial, session isolation and signed adapter health.

Owner setup: sign into Pay Money and open /manny-pay/treasury. Only a verified signature by the configured 99cd owner can enable real inventory trading and authorize that Pay Money account as an operator. Each actual transfer still requires explicit signing in CryptoWallet. Treasury creation does not fund it; sales require existing PHP liquidity. No private key or seed is configured on a server.

The release includes a moved, separately labelled practice portfolio. Practice balances cannot be spent. Legacy anonymous absolute balance writes and browser-created financial history have been replaced with authenticated atomic server operations. Cash-in requests remain pending until funding is independently verified.

Testing used isolated PostgreSQL fixtures and temporary test credentials. No live buy, sell or transfer should be claimed without actual owner-signed receipt evidence.
