// Security rules behavioral verification spec for Bluemoon Crystal Healing Store
// Validates the Dirty Dozen attack payloads against firestore.rules invariants.

export const DIRTY_DOZEN_CASES = [
  { name: 'Shadow Admin Injection on /users/{uid}', expected: 'PERMISSION_DENIED' },
  { name: 'Unverified Email Spoofing Admin Write on /products/{id}', expected: 'PERMISSION_DENIED' },
  { name: 'Unauthenticated Order Creation', expected: 'PERMISSION_DENIED' },
  { name: 'Client-Forged paymentStatus=paid on Order Create', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-User Order Read / List', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-User PII Read on /users/{uid}/private/info', expected: 'PERMISSION_DENIED' },
  { name: 'Customer Read of /inventory_ledger or /expenses', expected: 'PERMISSION_DENIED' },
  { name: 'Customer Price Tampering on /products/{id}', expected: 'PERMISSION_DENIED' },
  { name: 'Negative Stock Update on /products/{id}', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized / Malformed Document ID Poisoning', expected: 'PERMISSION_DENIED' },
  { name: 'Client-Spoofed Backdated Timestamp on Order Create', expected: 'PERMISSION_DENIED' },
  { name: 'Mutation or Deletion of /audit_logs/{id}', expected: 'PERMISSION_DENIED' },
] as const;
