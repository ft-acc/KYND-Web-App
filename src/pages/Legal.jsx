import PageHero from '../components/PageHero'
import Seo from '../components/Seo'
import CmsContent from '../components/CmsContent'
import { useCmsPage } from '../lib/cmsPages'

const Section = ({ title, body }) => (
  <div className="mt-8">
    <h2 className="font-heading text-lg font-bold text-charcoal">{title}</h2>
    <p className="mt-2 text-sm text-charcoal leading-relaxed whitespace-pre-line">{body}</p>
  </div>
)

export function TnC() {
  const cms = useCmsPage('terms-of-service')
  return (
    <div>
      <Seo title={cms?.title || 'Terms & Conditions'} description="Terms of use for the Kynd app and website." path="/tnc" />
      <PageHero title={cms?.title || 'Terms & Conditions'} subtitle={cms?.subtitle || 'Last updated: today.'} />
      <section className="py-14">
        <div className="max-w-3xl mx-auto px-6">
          {cms?.body ? (
            <CmsContent body={cms.body} />
          ) : (
            <>
              <p className="text-sm text-charcoal">
                By using the Kynd app and website, you agree to these Terms. Please read them carefully.
              </p>
              <Section title="1. Service" body="Kynd is a marketplace connecting households and workplaces with verified Partners and their trained, background-checked Field Agents. Services are offered subject to availability in your locality and as listed in the Kynd app." />
              <Section title="2. Bookings" body="Confirmed bookings are non-transferrable. You may reschedule or cancel a booking up to 2 hours before the slot at no charge. Late cancellations may attract a fee as per the Cancellation Policy." />
              <Section title="3. Pricing & payment" body="Prices are shown in Singapore dollars before you book. Pay securely by card through the in-app gateway (required for recurring plans, billed monthly in advance), or pay the Field Agent in cash after a one-time service." />
              <Section title="4. Conduct" body="You agree to provide a safe environment for the Field Agent and to treat them with respect. Kynd reserves the right to refuse service to any user violating this clause." />
              <Section title="5. Liability" body="Kynd's aggregate liability for any claim arising out of a service shall not exceed the value of the booking concerned." />
              <Section title="6. Contact" body="Questions? Email help@kynd.sg." />
            </>
          )}
        </div>
      </section>
    </div>
  )
}

export function PrivacyPolicy() {
  const cms = useCmsPage('privacy-policy')
  return (
    <div>
      <Seo
        title={cms?.title || 'Privacy Policy'}
        description="How Kynd collects, uses, stores, and protects your personal data under Singapore's Personal Data Protection Act (PDPA)."
        path="/privacy-policy"
      />
      <PageHero title={cms?.title || 'Privacy Policy'} subtitle={cms?.subtitle || 'Last updated: December 2026'} />
      <section className="py-14">
        <div className="max-w-3xl mx-auto px-6">
          {cms?.body ? (
            <CmsContent body={cms.body} />
          ) : (
            <>
              <p className="text-sm text-charcoal leading-relaxed">
                Kynd (&ldquo;Kynd&rdquo;, &ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;) respects your privacy and is committed to protecting your personal data in accordance with Singapore&apos;s Personal Data Protection Act 2012 (PDPA). This Privacy Policy explains how we collect, use, disclose, and safeguard your information when you browse kyndpro.com, create an account, or book home and office services through our platform.
              </p>

          <Section
            title="1. Information we collect"
            body={
              "We collect only the personal data necessary to provide and improve our services:\n\n" +
              "• Account & Contact Details: Your name, email address, Singapore mobile number, and encrypted account password.\n" +
              "• Booking & Service Details: Service address, postal code, Singapore planning area, selected services and add-ons, scheduling preferences, recurring cadence, special access instructions, and in-app messages between you and your assigned Field Agent.\n" +
              "• Payment Information: Online card payments are processed securely by our third-party payment provider (Airwallex). Kynd does not store your full card number or CVV; we retain only payment intent references, transaction status, and invoice totals.\n" +
              "• Service Verification Records: Reviews, ratings, support inquiries, and private on-site job checklists or verification photos captured for quality assurance and dispute resolution.\n" +
              "• Technical & Session Data: Essential httpOnly session cookies required to keep you signed in securely, IP address for rate limiting and fraud prevention, and basic browser/device diagnostics."
            }
          />

          <Section
            title="2. How we use your information"
            body={
              "We use your personal data to:\n\n" +
              "• Create and manage your Kynd account and authenticate your sessions.\n" +
              "• Match, schedule, and dispatch verified Partners / Service Providers and Field Agents for your one-time or recurring bookings.\n" +
              "• Process payments, apply eligible offers or referral discounts, and issue receipts or refunds.\n" +
              "• Communicate with you regarding booking confirmations, arrival updates, reschedules, cancellations, and customer support requests.\n" +
              "• Maintain platform safety, prevent fraud or abuse, enforce rate limits, and comply with legal or regulatory obligations in Singapore."
            }
          />

          <Section
            title="3. Sharing your information"
            body={
              "We do not sell your personal data. We share your information only as needed to fulfil your booking or operate the platform:\n\n" +
              "• Partners / Service Providers & Field Agents: Your service address, booking schedule, service notes, and contact number are shared with the assigned Partner / Service Provider and Field Agent solely to deliver your booked service. Field Agent access to your phone number is restricted close to the scheduled visit window.\n" +
              "• Payment & Infrastructure Providers: Airwallex (for online payment processing) and cloud/messaging providers (such as Meta WhatsApp Business API for operational dispatch alerts) under strict confidentiality and security obligations.\n" +
              "• Legal Requirements: Where required by Singapore law, court order, or regulatory authority, or to protect the safety and rights of our customers, partners, and platform."
            }
          />

          <Section
            title="4. Cookies & security"
            body={
              "Kynd uses strictly necessary, signed httpOnly session cookies to authenticate your account safely across the storefront and portals. We protect your data using HTTPS encryption in transit, bcrypt password hashing, role-scoped access controls, and private authenticated storage for on-site verification photos."
            }
          />

          <Section
            title="5. Data retention & your choices"
            body={
              "We retain your personal data only for as long as necessary to fulfil the purposes described in this policy, manage recurring bookings, resolve disputes, and meet statutory accounting or tax requirements in Singapore.\n\n" +
              "Under the PDPA, you have the right to:\n" +
              "• Access and update your profile and contact details from your account settings.\n" +
              "• Request deletion of your account at any time via kyndpro.com/delete-account or by emailing help@kynd.sg.\n" +
              "• Withdraw consent for optional communications by contacting us at help@kynd.sg (note that withdrawing consent for essential booking data may prevent us from fulfilling active bookings)."
            }
          />

          <Section
            title="6. Contact our Data Protection Officer"
            body={
              "If you have any questions about this Privacy Policy, wish to exercise your PDPA rights, or have a privacy concern, please contact our Data Protection Officer at help@kynd.sg.\n\n" +
              "We may update this Privacy Policy from time to time. The latest version will always be published at kyndpro.com/privacy-policy with its updated date."
            }
          />
            </>
          )}
        </div>
      </section>
    </div>
  )
}

export function CancellationPolicy() {
  const cms = useCmsPage('cancellation-policy')
  return (
    <div>
      <Seo title={cms?.title || 'Cancellation Policy'} description="How Kynd handles cancellations, reschedules and no-shows." path="/cancellation-policy" />
      <PageHero title={cms?.title || 'Cancellation Policy'} subtitle={cms?.subtitle || "Plans change. Here's how Kynd handles it."} />
      <section className="py-14">
        <div className="max-w-3xl mx-auto px-6">
          {cms?.body ? (
            <CmsContent body={cms.body} />
          ) : (
            <>
              <Section title="Free cancellation window" body="Cancel or reschedule up to 2 hours before the slot at no charge." />
              <Section title="Late cancellations" body="Cancellations within 2 hours of the slot may incur a fee equivalent to up to 50% of the booking value, applied to keep our Partners and Field Agents fairly compensated." />
              <Section title="No-show policy" body="If the Field Agent is unable to start the service due to no access (locked premises, no response), the full booking amount may be charged." />
              <Section title="Kynd-initiated cancellations" body="If a Field Agent cannot make it, the system auto-reassigns another qualified Field Agent. If none is available, we issue a full refund." />
            </>
          )}
        </div>
      </section>
    </div>
  )
}

export function Credits() {
  return (
    <div>
      <Seo title="Photo Credits" description="Photography credits for the Kynd website." path="/credits" />
      <PageHero title="Photo Credits" subtitle="With thanks to the photographers and illustrators who made this site beautiful." />
      <section className="py-14">
        <div className="max-w-3xl mx-auto px-6 text-sm text-charcoal">
          <p>All photography on this website is licensed via Unsplash under the Unsplash License unless otherwise stated.</p>
          <p className="mt-3">If you believe an image has been used incorrectly, please reach out to <a className="text-accent-700 font-semibold" href="mailto:help@kynd.sg">help@kynd.sg</a>.</p>
        </div>
      </section>
    </div>
  )
}
