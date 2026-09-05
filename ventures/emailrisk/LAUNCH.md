# Launch checklist

Everything in this directory is built, tested and ready to ship. What remains
is the part no agent can do for you: things that require a payment method, a
legal identity, or accepting someone's terms of service.

Budget: **€100.** Actual cost to launch: **€0–12.** That gap is the useful
finding, and the last section explains it.

---

## The five steps that need a human

### 1. Cloudflare account — 5 min, €0

Sign up at [dash.cloudflare.com](https://dash.cloudflare.com). The free Workers
plan allows 100,000 requests/day, which is far more headroom than this will
need before it is earning.

Then, from **My Profile → API Tokens**, create a token with the
*Edit Cloudflare Workers* template. Note it and your Account ID.

### 2. Deploy — 3 min, €0

```sh
cd ventures/emailrisk
npm install
npx wrangler login
npx wrangler deploy
```

This prints your live URL: `https://emailrisk-api.<subdomain>.workers.dev`.
Confirm it:

```sh
curl "https://emailrisk-api.<subdomain>.workers.dev/v1/check?email=test@mailinator.com"
```

You should get `"block_recommended": true`. At this point the API is live and
public — anyone who guesses the URL can use it free. Step 4 closes that.

### 3. RapidAPI listing — 10 min, €0

Create a provider account at [rapidapi.com/provider](https://rapidapi.com/provider),
add a new API pointing at your Workers URL, and paste the endpoint definitions
from `README.md`.

**Name it for search, not for cleverness.** Buyers find these by typing
"disposable email" into the marketplace. Something like
*Disposable Email & Signup Risk Detection* will be found; *EmailRisk* will not.
Marketplace search is the entire distribution strategy — there is no other
channel, by design.

Suggested tiers:

| Tier | Price | Quota |
| --- | --- | --- |
| Basic | Free | 500 req/mo |
| Pro | $9.99/mo | 20,000 req/mo |
| Ultra | $29.99/mo | 200,000 req/mo |
| Mega | $99.99/mo | 2,000,000 req/mo |

The free tier is customer acquisition, not charity: 500 calls is enough to
integrate and evaluate, not enough to run a signup form on.

### 4. Close the back door — 2 min, €0

RapidAPI gives you a proxy secret. Bind it so the Worker only answers calls
that came through the marketplace (and were therefore billed):

```sh
npx wrangler secret put RAPIDAPI_PROXY_SECRET
```

Verify the origin is now closed:

```sh
curl "https://emailrisk-api.<subdomain>.workers.dev/v1/check?email=a@b.com"
# -> 401 unauthorized
curl "https://emailrisk-api.<subdomain>.workers.dev/health"
# -> still 200, so uptime monitoring keeps working
```

**Do not skip this step.** Without it, anyone can use the API for free and
your marketplace listing earns nothing.

### 5. Hand the robot its keys — 2 min, €0

In the GitHub repository, under **Settings → Secrets and variables → Actions**,
add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from step 1.

From then on the weekly refresh commits and deploys on its own. Without these
secrets it still runs and still tests — it just stops before shipping.

---

## After that, nothing

The remaining work is done by `.github/workflows/emailrisk-refresh.yml` every
Monday: refetch, validate, test, commit, deploy. RapidAPI handles keys,
metering, invoicing, VAT and payouts. Cloudflare handles serving and scaling.

The one thing worth watching, roughly monthly: whether the weekly job is
still green. A permanently red refresh means the blocklist is aging, and an
aging blocklist is the whole product.

---

## Where the €100 actually goes

| Item | Cost |
| --- | --- |
| Cloudflare Workers (100k req/day) | €0 |
| RapidAPI listing | €0 + 20% of revenue |
| GitHub Actions (~2 min/month) | €0 |
| Domain name (optional) | ~€12/yr |
| **Launch total** | **€0–12** |

The €88 left over is not idle. It is the answer to the only good problem this
can have: exceeding 100,000 requests/day, at which point Workers Paid costs
$5/month. €88 is roughly **fifteen months of runway at a scale that would mean
the thing is working.**

That is the real finding from your original question. This business does not
need €100 — it needs about €12 and a week of build. The capital was never the
constraint. Distribution was, which is why every structural decision here
hands that problem to a marketplace that already has buyers searching.

## Honest expected value

Most RapidAPI listings earn nothing. The median is zero, and you should plan
for zero.

What makes this a fair bet anyway is the shape of the downside: the cost to
find out is €12 and it is already built, the running cost stays €0 whether it
earns or not, and no ongoing attention is required for it to keep working. If
it earns €30/month it has returned the entire €100 budget in five months. If it
earns nothing, it costs nothing to leave running.

That asymmetry — not the score, not the blocklist — is the actual product.
