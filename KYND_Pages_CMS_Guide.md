# How to Open & Use the KYND Pages CMS

The Pages CMS lives inside the **Superadmin Console** and lets you edit standard storefront pages (**About Us**, **Privacy Policy**, **Terms & Conditions**, **Cancellation Policy**, and **FAQ**) live without code deploys.

---

## Step 1 — Open Superadmin

- **Production:** `https://kyndpro.com/superadmin` (or `https://<your-domain>/superadmin`)
- **Local dev (`npm run dev:all`):** `http://localhost:5173/superadmin`
- **Local Docker (`npm run docker:all`):** `http://localhost:8080/superadmin`

## Step 2 — Sign In

Sign in with your **Admin / Superadmin** email and password at `/superadmin/login`.

## Step 3 — Open Pages CMS

1. In the left sidebar, click **Pages CMS** (located between **Serviceable City** and **Settings**).
2. Or go directly to `/superadmin/pages`.

---

## Step 4 — Select & Edit a Page

1. On the left panel, click the page you want to edit:
   - **About Us** (`/about`)
   - **Privacy Policy** (`/privacy-policy`)
   - **Terms & Conditions** (`/tnc`)
   - **Cancellation Policy** (`/cancellation-policy`)
   - **FAQ** (`/frequently-asked-questions`)
2. Check the badge next to each page:
   - **`Default`** — Currently showing built-in storefront copy.
   - **`CMS Live`** — Showing your custom published CMS content.
3. Update the **Page title**, **Subtitle / Last updated**, and **Page content**.

### Formatting Tips
- **Section heading:** Start a line with `## ` (e.g. `## 1. Information we collect`).
- **Paragraphs:** Leave a blank line between paragraphs.
- **Bullet lists:** Start each bullet line with `- ` (e.g. `- Verified Field Agents`).
- **FAQ page:** Write each question as `## Your question here?` followed by a blank line and the answer paragraph(s) underneath — it automatically renders as expandable FAQ accordions on the storefront.

---

## Step 5 — Preview & Publish

1. Click **Preview** (top right of the editor) to review the formatted layout before publishing.
2. Click **Save & publish** — changes go live immediately on the customer storefront.

## Resetting a Page to Default

If you ever want to revert a page back to the built-in storefront copy, click **Reset to default** at the top right of the editor and confirm.

---

## Live Storefront URLs

| CMS Page | Storefront Route |
|---|---|
| About Us | `/about` |
| Privacy Policy | `/privacy-policy` |
| Terms & Conditions | `/tnc` |
| Cancellation Policy | `/cancellation-policy` |
| FAQ | `/frequently-asked-questions` |
