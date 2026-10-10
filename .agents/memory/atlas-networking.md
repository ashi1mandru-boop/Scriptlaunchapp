---
name: Atlas networking
description: External Atlas connection failures and Replit's dynamic outbound network access.
---

An Atlas TLS handshake rejection does not establish that the password or database permissions are wrong. Verify Atlas Network Access and cluster availability before changing credentials or application logic; never disable certificate verification to work around the failure.

**Why:** Secure driver checks, including an IPv4-only attempt, returned a TLS internal alert before authentication, while production confirmed the database secret existed. Activating the user's Atlas network-access entry restored verified TLS connectivity and a read-only transaction without changing credentials or disabling certificate verification. App-only retries had not resolved the failure.

**How to apply:** Replit documentation says published apps use changing outbound IPs. If suggesting the Atlas `0.0.0.0/0` access-list entry for this hosting setup, explain that it permits connections from any IP and requires strong database authentication and least-privilege users. Atlas settings require the user's action unless an authorized management connection is available; do not claim live persistence works based on mocked tests.
