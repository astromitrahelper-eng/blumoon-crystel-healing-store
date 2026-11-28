# Security Specification — Bluemoon Crystal Healing Store

## 1. Data Invariants
1. **Identity Integrity**: A customer can only create or modify their own `/users/{userId}` profile, `/users/{userId}/private/info` PII, `/users/{userId}/addresses/{addressId}` addresses, and `/reviews/{reviewId}` where `userId == request.auth.uid`.
2. **No Self-Assigned Admin Roles**: No non-admin user may write to `/admins/{userId}` or elevate privileges via `/users/{userId}` shadow fields. Admin status requires verified email matching the bootstrapped owner or an existing `/admins/{uid}` document.
3. **Order Integrity**: Orders must be created with `userId == request.auth.uid`, `orderStatus == 'Pending'`, `paymentStatus == 'pending'`, non-negative financial totals, and server timestamps (`createdAt == request.time`, `updatedAt == request.time`). Customers cannot mark their own orders `paid` without admin/verified confirmation.
4. **PII Isolation**: Customer emails, phones, and delivery addresses are isolated to `/users/{userId}/private/*`, `/users/{userId}/addresses/*`, and `/orders/{orderId}` (readable only by the owner or an admin).
5. **Financial & Cost Confidentiality**: Wholesale `purchasePrice`, `inventory_ledger`, `expenses`, and `audit_logs` are strictly readable and writable only by admins.
6. **Path Variable Hardening**: Every single-document path ID enforces `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, `<= 128` chars), and every string/array enforces explicit upper bounds.

## 2. The "Dirty Dozen" Attack Payloads
1. **Shadow Admin Injection**: Authenticated customer attempts `POST /users/{uid}` with `{ role: 'admin', isAdmin: true }` -> `PERMISSION_DENIED` (blocked by `hasOnly`).
2. **Email Spoof Admin**: Unverified token (`email_verified: false`) with admin email attempts to write `/products/p1` -> `PERMISSION_DENIED`.
3. **Unauthenticated Order Forgery**: Unauthenticated client creates `/orders/ord1` -> `PERMISSION_DENIED`.
4. **Paid-Flag Fraud on Checkout**: Customer creates `/orders/ord1` with `paymentStatus: 'paid'` -> `PERMISSION_DENIED`.
5. **Other User Order Scraping**: Authenticated user A executes `get` or `list` on `/orders` belonging to user B -> `PERMISSION_DENIED`.
6. **PII Cross-Read**: Authenticated user A tries to read `/users/{userB}/private/info` or `/users/{userB}/addresses/addr1` -> `PERMISSION_DENIED`.
7. **Wholesale Cost Read**: Non-admin user tries to list `/inventory_ledger` or `/expenses` -> `PERMISSION_DENIED`.
8. **Product Price Tampering**: Customer updates `/products/p1` changing `price` from 2400 to 1 -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(['stockQuantity', 'soldStock', 'updatedAt'])`).
9. **Negative Stock Manipulation**: Customer updates `/products/p1` setting `stockQuantity: -5` -> `PERMISSION_DENIED`.
10. **ID Poisoning**: Client writes `/reviews/..%2F..%2Fadmins` or a 500-char doc ID -> `PERMISSION_DENIED` (`isValidId`).
11. **Backdated Order Timestamp**: Customer creates `/orders/ord1` with `createdAt: "2020-01-01T00:00:00Z"` -> `PERMISSION_DENIED` (`createdAt == request.time`).
12. **Audit Log Deletion**: Admin or user attempts to delete or mutate `/audit_logs/log1` -> `PERMISSION_DENIED` (`allow update, delete: if false`).
