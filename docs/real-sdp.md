# Trying Harambee against a real SDP

The tests in this repository use `mock-sdp`. A real platform behaves in ways a mock can
miss. Running against one found two bugs: the platform only takes a plain date in its
`created_at_after` filter, and it explains a rejected file with keys like `line 3 - phone`.
Both are fixed. This page says what has been checked, and how to repeat it.

## What has been checked

Checked against Stellar Disbursement Platform 7.1.0 running locally on testnet:

| Step | Result |
|---|---|
| `prepare` then `push`, phone contact with date of birth | Disbursement READY, payments match the instruction file, totals match |
| `prepare` then `push`, email contact with PIN | Same |
| A batch of 250, which the platform lists over three pages | `sync` found all 250 |
| A file the platform rejects | The CLI prints each `line N - field` message |
| A wrong asset id and a wrong API key | A clear one line error, and the batch can be pushed again |
| Pushing again after a rejected upload | Resumes the same disbursement, no second one |
| Starting a disbursement without funds | The platform refuses. Harambee never starts one |

Not checked yet:

- A payment reaching `SUCCESS`. That needs a receiver to register a wallet and the
  distribution account to hold funds. `sync` is tested against the mock for this.
- A real KoboToolbox form. `KoboSource` is tested against responses written from the
  Kobo API documentation. See the open issue in the `connectors` repository.

## Running a platform of your own

The platform's own setup is in `dev/docker-compose-sdp.yml` of
[stellar-disbursement-platform-backend](https://github.com/stellar/stellar-disbursement-platform-backend).
It needs a Postgres database and the `stellar/stellar-disbursement-platform-backend` image.
Things that cost time:

- Make two testnet keypairs, one for the distribution account and one for SEP-10, and fund
  the distribution account with Friendbot.
- `BASE_URL` and `SDP_UI_BASE_URL` need at least two domain parts. `http://sdp.localhost:8000`
  and `http://ui.localhost:3000` work. A tenant called `acme` is then reached at
  `http://acme.sdp.localhost:8000`. Node resolves `*.localhost`, so no `hosts` edit is needed.
- Add a tenant on the admin port (`POST /tenants`, basic auth with `ADMIN_ACCOUNT` and
  `ADMIN_API_KEY`). With `EMAIL_SENDER_TYPE=DRY_RUN` no mail is sent. Ask for a password
  reset with `POST /forgot-password` on the tenant address, and read the reset token from
  the platform log. Then `POST /reset-password`, `POST /login` and `POST /api-keys`.
- `GET /wallets` and `GET /assets` with the API key give the ids for `harambee.yml`.

Then put the tenant address in `sdp.baseUrl` and the key in `SDP_API_KEY`, and run the
steps in the README. Use invented registrations only.
