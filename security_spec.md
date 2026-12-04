# Security Specification — Pitasan Grocery Storefront

## 1. Data Invariants
1. **User Profile Ownership & PII Isolation**: A `/users/{userId}` document (including private fields like `email` and optional `phoneNumber`) may only be read, created, or updated by the verified authenticated user whose `request.auth.uid == userId`, with `data.uid == request.auth.uid` (and read by verified admins).
2. **Cart & Order Master Gate**: A `/users/{userId}/cart/{itemId}` or `/users/{userId}/orders/{orderId}` document cannot be created or accessed unless `/users/{userId}` exists and `userId == request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `uid`, `userId`, and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
4. **Order State & Admin Fulfillment**: Orders are created by verified active owners with `status == 'confirmed'`. Non-admins cannot read other users' orders or modify order status; only verified admins can list customer orders across users and update `status` through valid fulfillment stages (`confirmed`, `packing`, `in_transit`, `out_for_delivery`, `delivered`).
5. **Bounded Types & Sizes**: All IDs match `^[a-zA-Z0-9_\\-]+$` (`<= 128` chars), all strings enforce explicit `.size()` bounds, numeric quantities/prices are positive, and order `items` arrays are bounded (`size() >= 1 && size() <= 50`).
6. **Subscription Isolation**: `/subscriptions/{subscriptionId}` records must carry `userId == request.auth.uid` and may only be read/listed/created by the owning user.
7. **Public Reviews Integrity**: `/reviews/{reviewId}` contains zero PII (no email, phone, or street address), may be read when `isPublic == true`, may only be created by verified owners matching `userId == request.auth.uid` with rating `1..5`, and may only be deleted by the authoring owner or an admin.
8. **Admin Role Isolation & Anti-Escalation**: Only verified admins (`request.auth.token.email == 'sanchez.zairagrace.sabado@gmail.com'` or an existing `/admins/{uid}` record) can read/list all `/users`, list all customer orders, update order `status`, approve/decline `/recipes`, update user `role`/`accountStatus`, manage `/admins`, or write `/catalogItems` and `/siteSettings`. Regular viewers cannot self-assign `role` or `accountStatus`.
9. **Community Recipe Moderation & PII Isolation**: `/recipes/{recipeId}` stores no email/PII (`authorName` + `userId` only). Verified users can only submit recipes with `status == 'pending'` and `userId == request.auth.uid`. Public viewers only read `status == 'approved'` recipes (plus owners can read their own submissions). Only verified admins can update `status` (`approved` / `declined`) and `adminNote`.

## 2. Dirty Dozen Adversarial Payloads
1. **Unauthenticated Write**: `{ "userId": "u1", "productId": "sibuyas", "quantity": 1 }` sent without auth -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Same payload with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Cross-User Profile Read (PII Leak)**: User A `get(/users/userB)` -> `PERMISSION_DENIED`.
4. **Cross-User Cart Injection**: User A writes `/users/userB/cart/sibuyas` with `userId: "userA"` or `"userB"` -> `PERMISSION_DENIED`.
5. **Shadow / Ghost Field Injection**: `/users/userA` create containing extra `{ "isAdmin": true }` -> `PERMISSION_DENIED` (`hasOnly` check).
6. **ID Poisoning**: Document ID of 200 chars or containing invalid symbols (`../admin`) -> `PERMISSION_DENIED` (`isValidId`).
7. **Timestamp Forgery**: Create payload with client-backdated `createdAt` instead of `request.time` -> `PERMISSION_DENIED`.
8. **Negative Quantity / Price Tampering**: Cart item with `quantity: -5` or `price: -10` -> `PERMISSION_DENIED`.
9. **Unbounded Array / DoW Payload**: Order with `items` length 51 or `items[0]` non-map -> `PERMISSION_DENIED`.
10. **Immutable Field Mutation**: Updating `cart/{itemId}` while changing `userId` or `productId` -> `PERMISSION_DENIED`.
11. **Order Status Tampering**: Updating `/users/{userId}/orders/{orderId}` status after confirmation -> `PERMISSION_DENIED`.
12. **Blanket Subscription Scraping**: User A listing `/subscriptions` without `where('userId', '==', uid)` -> `PERMISSION_DENIED`.
