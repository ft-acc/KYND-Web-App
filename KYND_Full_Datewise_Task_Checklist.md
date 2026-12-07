# KYND – Full Date-wise Task Reference Checklist

Generated from the uploaded complete date-wise work log. This preserves the source entries; checkboxes are for your own review.

## 5-Aug-26
- [x] 
  - Work performed: Initiated the redesign of the Kynd platform UI and reviewed the existing interface.
  - Features/modifications: Started overall UI/UX improvements.

## 6-Aug-26
- [x] 
  - Work performed: Initiated the redesign of the Kynd platform UI and reviewed the existing interface.
  - Features/modifications: Started overall UI/UX improvements.

## 7-Aug-26
- [x] 
  - Work performed: Worked on the admin panel UI
  - Features/modifications: Admin panel UI changes remove unnecessary tabs on the adin panel make it more intuitive

## 8-Aug-26
- [x] 
  - Work performed: Worked on the admin panel UI
  - Features/modifications: Work on Client page and its api

## 8/10/2026
- [x] 
  - Work performed: Worked on the admin panel UI
  - Features/modifications: Work on Job page and its api

## 8/11/2026
- [x] 
  - Work performed: worked on the UI for kynd app new updates from client
  - Features/modifications: Work help moments page and analystics

## 8/12/2026
- [x] 
  - Work performed: Worked on the admin panel Dashboard
  - Features/modifications: Fixing the alignment issue and also in the form to add the service category

## 8/13/2026
- [x] 
  - Work performed: Worked on the admin panel Dashboard
  - Features/modifications: Add a new form to add the job and the service provider

## 8/14/2026
- [x] 
  - Work performed: Worked on the admin panel Dashboard
  - Features/modifications: Add provider assign modal for the super admin and manage the service allotation logic

## 8/15/2026
- [x] 
  - Work performed: Superadmin access to all the service providers services
  - Features/modifications: Superadmin should be able to assign the task to other service provider if the orignal one has issue with the job

## 8/17/2026
- [x] 
  - Work performed: Work on the landing page of the KYND website and working on the deplpoyment to be pushed on live server for sajid to review it
  - Features/modifications: Worked on the KYND Ladning page set time before the actual launch get the email of the customer and use it later for the marketting purpose

## 8/18/2026
- [x] 
  - Work performed: Alignment issue on the Landing pafe fixed that
  - Features/modifications: too much gaps on the landing page and on the mobile view images where cut not visible properly
  - Bugs fixed: too much gaps on the landing page and on the mobile view images where cut not visible properly

## 8/19/2026
- [x] 
  - Work performed: Work on the API for the customer front for the help moments
  - Features/modifications: adding multiple services under the help moments to help customer for bundle the services and add the discount price accoridngly

## 8/20/2026
- [x] 
  - Work performed: Work on serviceable city UI on the Superadmin fetch the cities from the db and also the area that same will be shown in the customer front while filling the address
  - Features/modifications: Work on serviceable city UI on the Superadmin

## 8/21/2026
- [x] 
  - Work performed: Fix the services for that city not populated properly on the UI and Configure Docker + Apache subpath deployment for /mykynd.
  - Features/modifications: Fix the services for tha city and Configure Docker + Apache subpath deployment for /mykynd.
  - Bugs fixed: Fix the services for tha city that where not populating properly

## 8/22/2026
- [x] 
  - Work performed: Unified the Storefront, Admin, Provider, and Superadmin applications under a single origin using path-based routing.
  - Features/modifications: Application Architecture & Development Environment

## 8/24/2026
- [x] 
  - Work performed: Aligned routing configurations across both Vite and Docker environments.
  - Features/modifications: Application Architecture & Development Environment

## 8/25/2026
- [x] 
  - Work performed: Api not able to fetch the services on the customer front
  - Features/modifications: Customer store front issue
  - Bugs fixed: resolving the api issue

## 8/26/2026
- [x] 
  - Work performed: Added dynamic /help/<slug> routes to the storefront.
  - Features/modifications: Implemented dynamic Help Moments pages with API-based slug resolution, full CRUD management through Superadmin, and production seed data for four subcategories with their associated service links.

## 8/27/2026
- [x] 
  - Work performed: Implemented complete CRUD operations (Create, Read, Update, Delete).
  - Features/modifications: full CRUD management through Superadmin, and production seed data for four subcategories with their associated service links.

## 8/28/2026
- [x] 
  - Work performed: Added a standalone database migration to introduce the slug column to the service_subcategories table.
  - Features/modifications: Added a standalone database migration to introduce the slug column in the service_subcategories table, enabling slug-based API lookups and dynamic routing for Help Moments pages.

## 8/29/2026
- [x] 
  - Work performed: Configured Nginx alias for /mykynd/images/ to serve storefront images directly from disk.
  - Features/modifications: Fixed Nginx routing for APP_BASE subfolder deployments, configured direct disk-based serving of bundled storefront images using aliases, prioritized local image delivery over backend proxying, and corrected the document root to resolve /mykynd/ 404 errors.

## 8/31/2026
- [x] 
  - Work performed: Removed unnecessary Search heading, improved supporting text visibility, refined icon sizing and alignment, and standardized the colour palette.
  - Features/modifications: Customer Experience, Localization & Booking Flow Optimization

## 9/1/2026
- [x] 
  - Work performed: Added Multer middleware to handle image uploads through the backend API.
  - Features/modifications: Implemented direct image upload functionality for catalog services, replacing the predefined image dropdown. Added a secure backend upload API using Multer, local image storage, image preview and removal options in the Superadmin modal, and seamless image rendering across the storefront and admin catalog.

## 9/2/2026
- [x] 
  - Work performed: 1. Migrated Admin and Superadmin to the Catalog Services module and removed the legacy Services page.
  - Features/modifications: 1. Unified service management through the Catalog Services module.
  - Bugs fixed: 1. Removed dependency on the outdated legacy Services page.

## 9/3/2026
- [x] 
  - Work performed: 1. Updated the provider view to always display the next uncompleted visit for recurring bookings.
  - Features/modifications: 1. Automatic display of the next pending visit in the provider interface.
  - Bugs fixed: 1. Improved visibility of pending visits in the provider application.

## 9/4/2026
- [x] 
  - Work performed: 1. Added SEO meta tags, JSON-LD structured data, robots.txt and sitemap functionality to improve storefront search engine visibility.
  - Features/modifications: 1. Added SEO metadata, structured data, search engine crawling instructions and sitemap support.
  - Bugs fixed: 1. Addressed missing SEO metadata and sitemap configuration affecting search engine indexing.

## 9/5/2026
- [x] 
  - Work performed: Configured the Docker application stack to serve directly from the domain root for kyndpro.com.
  - Features/modifications: Enabled domain-root deployment through Docker configuration.
  - Bugs fixed: Corrected Docker routing and deployment configuration to support root-level domain access.

## 9/7/2026
- [x] 
  - Work performed: Removed the Wallet payment option from the checkout payment selector to simplify the payment selection process.
  - Features/modifications: Updated the checkout payment selector.
  - Bugs fixed: Prevented customers from selecting an unavailable or unsupported Wallet payment option.

## 9/8/2026
- [x] 
  - Work performed: Work in progress on admin dashboard enhancements, profile integration, and booking flow improvements.
  - Features/modifications: Ongoing admin dashboard development and UI improvements.
  - Bugs fixed: Pending implementation and testing. No specific bug fixes confirmed yet.

## 9/9/2026
- [x] 
  - Work performed: Work in progress on admin dashboard enhancements, profile integration, and booking flow improvements.
  - Features/modifications: Ongoing admin dashboard development and UI improvements.
  - Bugs fixed: Pending implementation and testing. No specific bug fixes confirmed yet.

## 9/10/2026
- [x] 
  - Work performed: Updated the admin panel sidebar navigation, dashboard interface, and city management form to improve usability and consistency.
  - Features/modifications: Updated sidebar layout and navigation elements.

## 9/11/2026
- [x] 
  - Work performed: Updated the admin panel sidebar navigation, dashboard interface, and city management form to improve usability and consistency.
  - Features/modifications: Updated sidebar layout and navigation elements.
  - Bugs fixed: Addressed UI inconsistencies across the sidebar, dashboard, and city form.

## 9/12/2026
- [x] 
  - Work performed: Implemented messaging functionality within the booking module to enable communication between customers and service providers regarding their bookings.
  - Features/modifications: Added booking-related messaging functionality.
  - Bugs fixed: Improved communication flow and addressed gaps in booking-related interactions.

## 9/14/2026
- [x] 
  - Work performed: Developed a dedicated messaging system to improve communication between customers and service providers, with a centralized conversation interface and unread message tracking.
  - Bugs fixed: Improved navigation between booking details and conversations.

## 9/15/2026
- [x] 
  - Work performed: Strengthened the application's core backend workflows to improve security, reliability, and production readiness across authentication, payments, and booking management.
  - Features/modifications: Implemented server-side pricing validation to prevent unauthorized price manipulation.
  - Bugs fixed: Addressed potential client-side pricing manipulation.

## 9/16/2026
- [x] 
  - Work performed: 1. Created a sanitized catalog seed migration using data from the existing urban_service database dump.
  - Features/modifications: 1. Added a reusable and sanitized database migration for catalog data initialization.
  - Bugs fixed: 1. Improved consistency and reliability of catalog data initialization.

## 9/17/2026
- [x] 
  - Work performed: Updated website footers to display kynd.sg contact email addresses and the official site domain.
  - Features/modifications: Improved website footer information with official contact details and domain references.
  - Bugs fixed: Addressed missing or outdated contact information in website footers.

## 9/18/2026
- [x] 
  - Work performed: 1. Updated the admin seed script to use the repository-root .env configuration for connecting to the Docker-based MySQL database.
  - Features/modifications: 1. Improved database seed script configuration for Docker MySQL environments.
  - Bugs fixed: 1. Fixed environment configuration issues affecting the admin seed script's Docker MySQL connection.

## 9/19/2026
- [x] 
  - Work performed: 1. Updated the admin seed database configuration to use the correct MySQL port (mysql:3306) for connections within the Docker network.
  - Features/modifications: 1. Standardized database connection settings for Docker-based MySQL environments.
  - Bugs fixed: 1. Fixed incorrect database port configuration that prevented the admin seed script from connecting to MySQL inside Docker.

## 9/21/2026
- [x] 
  - Work performed: 1. Merged the feature/new-changes branch into the main branch to integrate the latest application updates.
  - Features/modifications: 1. Integrated new feature development into the main application branch.
  - Bugs fixed: 1. Addressed branch integration differences during feature merging.

## 9/22/2026
- [x] 
  - Work performed: Enhanced the customer booking journey by defining category-to-subcategory navigation, developing the required selection interfaces, and integrating dynamic pricing based on customer selections and service configurations.
  - Features/modifications: 1. Implemented category-based navigation to help customers browse relevant subcategories.
  - Bugs fixed: 1. Improved navigation between categories and their relevant subcategories.

## 9/23/2026
- [x] 
  - Work performed: Reworked the service catalog structure to support a hierarchical Category ? Subcategory ? Service model. Integrated structured service metadata, separated add-on services from regular storefront listings, and improved navigation across the customer booking journey.
  - Features/modifications: 1. Restructured the catalog taxonomy to support Category ? Subcategory ? Service hierarchy.
  - Bugs fixed: 1. Addressed limitations in the previous flat catalog structure.

## 9/24/2026
- [x] 
  - Work performed: Enhanced catalog service configuration by introducing structured worker and pricing information, implementing separate add-on service management, improving storefront price handling, and upgrading image storage to ensure uploaded assets remain available across deployments.
  - Features/modifications: 1. Added worker count configuration for catalog services.
  - Bugs fixed: 1. Addressed limitations in service worker count and pricing configuration.

## 9/25/2026
- [x] 
  - Work performed: Enhanced customer authentication handling, improved Superadmin catalog service configuration, and reviewed image storage implementation to ensure service images remain persistent across Docker deployments.
  - Features/modifications: 1. Updated authentication handling across the customer booking flow.
  - Bugs fixed: 1. Addressed authentication inconsistencies during customer booking.

## 9/26/2026
- [x] 
  - Work performed: Implemented enhancements to the recurring booking system, restructured database support for the updated service catalog, and expanded Superadmin catalog management capabilities to support advanced service configurations and add-on management.
  - Features/modifications: 1. Implemented recurring booking plans supporting weekly, biweekly and monthly/four-weekly schedules.
  - Bugs fixed: 1. Addressed limitations in recurring booking frequency and scheduling options.

## 9/28/2026
- [x] 
  - Work performed: 1. Enhanced the backend recurrence engine to support the newly introduced recurring booking plans.
  - Features/modifications: 1. Extended backend support for multiple recurring booking schedules.
  - Bugs fixed: 1. Addressed limitations in the backend recurrence engine for handling new booking frequencies.

## 9/29/2026
- [x] 
  - Work performed: 1. Redesigned the Cleaning booking flow by replacing the existing variant list with a "Your Home" selection interface.
  - Features/modifications: 1. Introduced a home-based cleaning configuration instead of the traditional service variant list.
  - Bugs fixed: 1. Addressed limitations in the previous Cleaning service variant selection flow.

## 9/30/2026
- [x] 
  - Work performed: 1. Integrated Waxing services into the Threading service flow to provide a combined service selection experience.
  - Features/modifications: 1. Combined Waxing and Threading service selection within a unified flow.
  - Bugs fixed: 1. Fixed viewport jumping when switching between service variants.

## 10/1/2026
- [x] 
  - Work performed: 1. Developed an Office Size Picker with six premises-size bands, ranging from 1,000–2,000 sqft to 7,001+ sqft.
  - Features/modifications: 1. Introduced six office-size selection bands for Office Cleaning services.
  - Bugs fixed: 1. Addressed limitations in the Office Cleaning booking interface by introducing dedicated office-size selection.

## 10/2/2026
- [x] 
  - Work performed: Enhanced the Office Cleaning storefront booking flow by introducing recurring service plans and dedicated onsite cleaner options, with pricing determined by office size and cleaner requirements.
  - Features/modifications: 1. Added a recurring plan for 3 times per week.
  - Bugs fixed: 1. Addressed missing recurring plan options in the Office Cleaning booking flow.

## 10/3/2026
- [x] 
  - Work performed: 1. Tested the deployed Kynd website to verify the functionality of recently implemented features.
  - Features/modifications: 1. Validated the deployed application and its major customer-facing workflows.
  - Bugs fixed: 1. Fixed opacity and visibility issues in the provider chat overlay.

## 10/5/2026
- [x] 
  - Work performed: 1. Updated dedicated cleaner hour configuration within recurring bookings.
  - Features/modifications: 1. Improved dedicated cleaner hour handling for recurring service plans.
  - Bugs fixed: 1. Corrected dedicated cleaner hour handling in recurring bookings.

## 10/6/2026
- [x] 
  - Work performed: Enhanced the catalog system to support subcategory-level office pricing, configurable hero artwork, and additional service information. Updated the catalog API to provide the required pricing, home-size and hero image data to the storefront.
  - Features/modifications: 1. Added office pricing configuration at the subcategory level.
  - Bugs fixed: 1. Addressed limitations in configuring office pricing at the subcategory level.

## 10/7/2026
- [x] 
  - Work performed: Redesigned the provider dashboard to focus on operational activities rather than financial and unnecessary performance metrics. Improved task visibility by introducing urgency indicators for pending and time-sensitive jobs.
  - Features/modifications: 1. Removed the Earnings section from the provider dashboard.
  - Bugs fixed: 1. Removed irrelevant financial information from the provider dashboard.

## 10/8/2026
- [x] 
  - Work performed: Developed the initial Vendor Portal ecosystem, covering backend infrastructure, secure vendor authentication, job and offer management, financial modules, and a dedicated vendor-facing web application. Established the core workflows required for vendors to manage their operations independently.
  - Features/modifications: 1. Created the vendor database schema to support vendor accounts, jobs, offers, assignments, payouts and team certifications.
  - Bugs fixed: 1. Strengthened vendor session handling to prevent unauthorized access.

## 10/9/2026
- [x] 
  - Work performed: Implemented the vendor onboarding functionality within Superadmin, enabling administrators to create and manage vendor accounts through dedicated backend APIs and a new Vendor management interface.
  - Features/modifications: 1. Created vendor management API endpoints using GET, POST and PATCH methods.
  - Bugs fixed: 1. Prevented incomplete vendor registration by combining vendor and owner account creation into one transaction.

## 10/10/2026
- [x] 
  - Work performed: 1. Developed vendor service APIs to retrieve public listings, support Superadmin review and approval, and enable direct customer bookings.
  - Features/modifications: 1. Introduced public vendor service listing and retrieval functionality.
  - Bugs fixed: 1. Improved integration between vendor service listings and the Superadmin approval workflow.

## 10/12/2026
- [x] 
  - Work performed: Developed the vendor payout management system with automated weekly payout processing, financial tracking, payout reporting and administrative controls. Also introduced a dedicated Job Details page to improve job monitoring, assignment and status management.
  - Features/modifications: 1. Implemented a complete vendor payout system with weekly Monday–Sunday payout cycles.
  - Bugs fixed: 1. Improved accuracy and consistency of weekly vendor payout calculations.

## 10/13/2026
- [x] 
  - Work performed: Performed end-to-end validation of recurring booking workflows and continued development of vendor financial operations and job management features. Focused on scheduling reliability, secure payout processing, financial reporting and administrative job controls.
  - Features/modifications: 1. Conducted end-to-end testing of recurring booking rescheduling and visit-skipping functionality.
  - Bugs fixed: 1. Identified and addressed issues in recurring booking rescheduling and visit-skipping workflows.

## 10/14/2026
- [x] 
  - Work performed: 1. Implemented date validation and chronological ordering checks across booking schedules.
  - Features/modifications: 1. Added date validation to prevent invalid booking schedules.
  - Bugs fixed: 1. Addressed invalid date and chronological ordering issues in booking schedules.

## 10/15/2026
- [x] 
  - Work performed: Enhanced the vendor booking and offer distribution workflow by integrating automatic offer creation into the customer booking process, introducing offer expiry handling, and developing real-time notification capabilities for vendors.
  - Features/modifications: 1. Integrated vendor offer creation into the POST /api/bookings endpoint.
  - Bugs fixed: 1. Addressed the gap between customer booking creation and vendor offer generation.

## 10/16/2026
- [x] 
  - Work performed: Enhanced vendor operations by improving automated offer handling, introducing real-time notification support, and updating team management and job creation workflows to better align with vendor service categories.
  - Features/modifications: 1. Implemented automatic expiry handling for vendor offers that remain unaccepted.
  - Bugs fixed: 1. Improved handling of expired and unaccepted vendor offers.

## 10/17/2026
- [x] 
  - Work performed: Enhanced the Vendor Portal job management system with automated checklist initialization, job activity tracking, photo and messaging capabilities, and late-job monitoring. Redesigned the Job Details interface to provide vendors with a centralized view of job progress, assigned workers, customer information and operational actions.
  - Features/modifications: 1. Enhanced job APIs to automatically initialize job checklists when a job is created.
  - Bugs fixed: 1. Addressed missing automatic checklist initialization for newly created jobs.

## 10/19/2026
- [x] 
  - Work performed: Enhanced the integration between customer bookings and vendor-managed jobs by establishing direct database relationships and updating the offer acceptance workflow. Improved dispatch coordination to prevent conflicts between marketplace provider assignments and vendor-managed bookings.
  - Features/modifications: 1. Added vendor_id and vendor_job_id columns to the bookings database schema to establish relationships between customer bookings and vendor jobs.
  - Bugs fixed: 1. Addressed missing relationships between customer bookings and vendor jobs.

## 10/20/2026
- [x] 
  - Work performed: Enhanced vendor team management and marketplace integration by introducing centralized skill validation, improving provider matching, and consolidating marketplace-assigned bookings into vendor operational dashboards. Revised the vendor portal scope by deferring the offer inbox functionality to a later phase.
  - Features/modifications: 1. Implemented centralized skill-tag resolution and catalog validation through the shared providerSkills module.
  - Bugs fixed: 1. Addressed inconsistencies in skill-tag mapping across vendor services and marketplace categories.

## 10/21/2026
- [x] 
  - Work performed: Enhanced vendor management and automated job allocation by integrating marketplace bookings into vendor dashboards and introducing category-based vendor assignment. Improved the allocation workflow to identify eligible vendors and field staff based on service requirements, availability and scheduling constraints.
  - Features/modifications: Vendor Dashboard Integration
  - Bugs fixed: 1. Addressed fragmented marketplace booking visibility across vendor dashboards.

## 10/22/2026
- [x] 
  - Work performed: Enhanced vendor allocation management, reviewed financial calculations and worked on coordinator-side functionality to improve operational coordination and assignment management.
  - Features/modifications: 1. Enhanced the Superadmin interface to display all eligible vendors for each service category.
  - Bugs fixed: 1. Improved visibility of eligible vendors during category assignment.

## 10/23/2026
- [x] 
  - Work performed: 1. Reviewed vendor-related numerical data and recalculated figures to verify the accuracy of financial calculations and reporting.
  - Features/modifications: 1. Improved accuracy and consistency of vendor financial calculations.
  - Bugs fixed: 1. Identified and addressed discrepancies in vendor-related calculations.

## 10/24/2026
- [x] 
  - Work performed: Enhanced vendor operations by introducing configurable vendor allocation strategies, improving category and rate management, extending expense tracking to marketplace bookings, and refining staff-cost and service-duration calculations across different booking sources.
  - Features/modifications: 1. Implemented configurable vendor-level allocation strategies, including Round-Robin and Least-Assigned Vendor.
  - Bugs fixed: 1. Improved fairness and consistency in vendor job distribution.

## 10/26/2026
- [x] 
  - Work performed: Reviewed and improved backend financial calculations to ensure accurate vendor earnings and profitability reporting across marketplace and vendor-created jobs. Introduced a dedicated first-time vendor onboarding experience with a structured setup process to help vendors configure their business operations before accessing the dashboard.
  - Features/modifications: 1. Reviewed backend calculations for vendor earnings, staff costs, supplies, net profit and profit margin.
  - Bugs fixed: 1. Addressed inconsistencies in vendor earnings and financial calculations.

## 10/27/2026
- [x] 
  - Work performed: Enhanced the Vendor Portal by improving the Job Details interface, consolidating vendor management into a unified operational dashboard, and introducing an accessible onboarding section to help vendors complete their business setup and manage outstanding requirements.
  - Features/modifications: 1. Updated the Job Details page to include all required fields, information and actions from the shared UI reference.
  - Bugs fixed: 1. Addressed missing information and actions on the Job Details page compared with the shared UI reference.

## 10/28/2026
- [x] 
  - Work performed: 1. Developed a reusable DateTimePicker component to replace native datetime-local inputs across Service Details, Cart, Bookings, and Booking Details pages.
  - Features/modifications: 1. Introduced a shared date and time picker for consistent use across booking-related pages.
  - Bugs fixed: 1. Replaced inconsistent native date and time inputs with a shared component.

## 10/29/2026
- [x] 
  - Work performed: 1. Reviewed backend calculations related to vendor earnings, staff costs, supplies, net profit, and profit margin to verify the accuracy of financial figures.
  - Features/modifications: 1. Reviewed the financial calculation logic for vendor profitability and operational expenses.

## 10/30/2026
- [x] 
  - Work performed: 1. Continued testing the vendor flow to validate the end-to-end workflow and ensure that vendor-related operations function as expected.
  - Features/modifications: 1. Validated vendor-side workflows and overall usability through testing.
  - Bugs fixed: Reviewed the vendor experience for consistency and usability.

## 10/31/2026
- [x] 
  - Work performed: 1. Tested the KYND platform in mobile view to review responsiveness and functionality across smaller screen sizes.
  - Features/modifications: 1. Reviewed mobile layouts and user flows to identify responsive design and usability improvements.

## 11/2/2026
- [x] 
  - Work performed: 1. Started preparing a chronological record of discussions with Sajid, including the instructions and requested changes.

## 24-Nov-26
- [ ] **Content & Branding — ** [Pending]
  - Requirement/Description: Privacy Policy
  - Acceptance criteria: Update Privacy Policy using revised content to be supplied by client.
  - Priority: Medium
  - Status note: Blocked — awaiting revised legal content from client (`src/pages/Legal.jsx` currently has placeholder copy).

- [ ] **Content & Branding — ** [Pending]
  - Requirement/Description: Terms & Conditions
  - Acceptance criteria: Update Terms & Conditions using revised content to be supplied by client.
  - Priority: Medium
  - Status note: Blocked — awaiting revised legal content from client (`src/pages/Legal.jsx` currently has draft copy).

- [ ] **Content & Branding — ** [Pending]
  - Requirement/Description: FAQs
  - Acceptance criteria: Replace/update FAQs using revised content to be supplied by client.
  - Priority: Medium
  - Status note: Blocked — awaiting revised FAQ content from client (`src/pages/FAQ.jsx`).

- [x] **Content & Branding — ** [Done]
  - Requirement/Description: Meta description and About content
  - Acceptance criteria: Remove references to services not currently available in the catalogue; align all descriptions with live services.
  - Priority: High
  - Status note: Verified & updated `index.html`, `src/lib/site.js`, `src/pages/Services.jsx`, `src/pages/About.jsx`, and `public/sitemap.xml` to align strictly with live catalog categories (Home Cleaning, Office Cleaning, Wellness @ Home, Beauty Services, Pest Control).

- [x] **Content & Branding — ** [Done]
  - Requirement/Description: Services page images
  - Acceptance criteria: Add relevant images for services displayed on https://kyndpro.com/services.
  - Priority: High
  - Status note: Verified `src/pages/Services.jsx` and `src/components/home/Services.jsx` with `[img, groupImg, heroImg]` fallback chain against `/images/`.

- [x] **Content & Branding — ** [Done]
  - Requirement/Description: Favicon
  - Acceptance criteria: Add the approved KYND favicon across the website.
  - Priority: Low
  - Status note: Verified branded `favicon.svg`, `favicon.png`, and `apple-touch-icon.png` wired across all 5 SPAs.

- [x] **Content & Branding — ** [Done]
  - Requirement/Description: 404 page
  - Acceptance criteria: Create and configure a branded 404 / page-not-found experience.
  - Priority: Medium
  - Status note: Verified `src/pages/NotFound.jsx` wired to catch-all `*` route in `src/App.jsx`.

- [x] **Booking Journey — ** [Done]
  - Requirement/Description: Booking option terminology
  - Acceptance criteria: Replace “Instant” with “ASAP” throughout the customer journey and related UI.
  - Priority: High
  - Status note: Replaced all remaining customer-facing "Instant" labels with "ASAP" across `ServiceDetail.jsx`, `Cart.jsx`, `Checkout.jsx`, `BookingConfirmed.jsx`, `BookingDetail.jsx`, and `Steps.jsx`.

- [x] **Booking Journey — ** [Done]
  - Requirement/Description: Booking option defaults
  - Acceptance criteria: Do not preselect “ASAP” or another booking option; let customers choose each step themselves.
  - Priority: High
  - Status note: Removed preselected booking options in `ServiceDetail.jsx` (`useState(null)`) and `Cart.jsx` (`useState(null)`) with inline validation prompts.

- [x] **Booking Journey — ** [Done]
  - Requirement/Description: Confirm Booking redirect
  - Acceptance criteria: Fix the flow where selecting services, entering an address and clicking “Confirm Booking” redirects the customer to the login page unexpectedly.
  - Priority: Critical
  - Status note: Persisted booking/checkout form drafts in `sessionStorage` before redirecting unauthenticated users to `/login` and restored them automatically on return.

- [x] **Booking Journey — ** [Done]
  - Requirement/Description: Sign-up and booking experience
  - Acceptance criteria: Review and fix the end-to-end registration and booking journey; remove broken or confusing steps.
  - Priority: Critical
  - Status note: Forwarded `location.state` between `Login.jsx` and `Signup.jsx` and updated `Signup.jsx` to redirect back to the customer's booking page instead of hardcoded `/`.

- [x] **Booking Journey — ** [Done]
  - Requirement/Description: Singapore area list
  - Acceptance criteria: Replace the limited Marina Bay and Changi Airport options with a comprehensive list of Singapore areas.
  - Priority: High
  - Status note: Expanded to 44 active Singapore planning areas via `backend/db/migrations/027-expand-singapore-areas.sql` and updated `GET /api/cities/by-name/:name`.

- [ ] **Packages — ** [Pending]
  - Requirement/Description: Service packages
  - Acceptance criteria: Implement packages once the client shares package definitions, pricing and rules.
  - Priority: High
  - Status note: Blocked — awaiting package definitions, pricing, and rules from client.

- [x] **Offers & Vouchers — ** [Done]
  - Requirement/Description: Offers functionality
  - Acceptance criteria: Investigate why offers are not working, fix the underlying issues and test offer eligibility/application.
  - Priority: Critical
  - Status note: Verified atomic first-booking discount reservation/redemption, referral code validation, and recurring plan discounts server-side and client-side.

- [ ] **Offers & Vouchers — ** [Pending]
  - Requirement/Description: Voucher usage rules
  - Acceptance criteria: Make voucher applicability configurable from the backend, including whether it applies only to the first booking/instance or to a defined recurring cadence.
  - Priority: High
  - Status note: Pending — current backend supports hardcoded first-booking and referral discounts; dedicated `vouchers` schema, API, and Superadmin UI for configurable cadence/first-instance rules still need to be built.

- [ ] **Payments & Notifications — ** [Pending]
  - Requirement/Description: Email confirmation
  - Acceptance criteria: Verify registration confirmation emails; investigate why no confirmation email was received after sign-up.
  - Priority: Critical
  - Status note: Blocked — no SMTP or transactional email provider is configured in `backend/db`.

- [ ] **Payments & Notifications — ** [Pending]
  - Requirement/Description: Email notifications
  - Acceptance criteria: Verify all required transactional email events and delivery.
  - Priority: High
  - Status note: Blocked — no SMTP or transactional email provider is configured in `backend/db` (`/api/auth/forgot-password` returns 503).

- [ ] **Payments & Notifications — ** [Pending]
  - Requirement/Description: Push notifications
  - Acceptance criteria: Verify push notification integration, permissions, triggers and delivery.
  - Priority: High
  - Status note: Blocked — no Web Push / VAPID / FCM / service worker integration implemented yet.

- [ ] **Payments & Notifications — ** [Pending]
  - Requirement/Description: Airwallex configuration
  - Acceptance criteria: Complete Airwallex configuration for the intended environment and confirm credentials, webhooks and payment settings.
  - Priority: Critical
  - Status note: Partially complete — implemented `POST /api/payments/webhook` with HMAC-SHA256 signature verification, updated statement descriptor to `KYND Services`, and documented `AIRWALLEX_WEBHOOK_SECRET` & `VITE_AIRWALLEX_ENV`; awaiting real `AIRWALLEX_CLIENT_ID`, `AIRWALLEX_API_KEY`, and `AIRWALLEX_WEBHOOK_SECRET` credentials.

- [ ] **Payments & Notifications — ** [Pending]
  - Requirement/Description: Airwallex end-to-end testing
  - Acceptance criteria: Test successful, failed, cancelled and webhook-updated payment flows before go-live.
  - Priority: Critical
  - Status note: Blocked — awaiting live/demo Airwallex credentials for hosted checkout & webhook E2E tests (5/5 server-side verification & webhook HMAC unit tests passing in `test-payment-verification.mjs`).

- [x] **Portals & Access — ** [Done]
  - Requirement/Description: Terminology standardisation
  - Acceptance criteria: Use consistent role terminology across UI, URLs, documentation and workflows: Superadmin; Partner / Service Provider; Field Agent.
  - Priority: Critical
  - Status note: Standardised UI labels, page titles, login headers, sidebar role badges, and footer links across Superadmin, Partner / Service Provider (`/vendor/`), and Field Agent (`/provider/`).

- [x] **Portals & Access — ** [Done]
  - Requirement/Description: Portal login fixes
  - Acceptance criteria: Fix login/authentication issues for Superadmin, Partner / Service Provider and Field Agent portals.
  - Priority: Critical
  - Status note: Verified role-scoped session cookies and fixed `POST /api/auth/logout` to clear `VENDOR_SESSION_COOKIE_NAME` when `X-Helpr-Expected-Role: vendor` is sent (`test-session-cookie-selection.mjs` passing).

- [x] **Portals & Access — ** [Done]
  - Requirement/Description: Portal URLs and routing
  - Acceptance criteria: Correct portal URLs, redirects and route access for all three roles.
  - Priority: Critical
  - Status note: Verified unified single-origin routing across Vite dev and Docker gateway (`/`, `/vendor/`, `/provider/`, `/superadmin/`).

- [x] **Portals & Access — ** [Done]
  - Requirement/Description: Portal reviewability
  - Acceptance criteria: Ensure the client can access and review the Vendor/Service Provider and Field Agent areas without blockers.
  - Priority: Critical
  - Status note: Added direct portal links in storefront footer, fixed Admin/Vendor cookie collision, removed stray `vendor/public/_debug-login.html`, and documented `/vendor/` in `README.md`.

- [x] **QA & Release — ** [Done]
  - Requirement/Description: Offers and voucher regression
  - Acceptance criteria: Test offer application and voucher rules, including first-instance and recurring booking cases.
  - Priority: High
  - Status note: Passing regression tests across `test-recurring-pricing.mjs`, `test-referrals.mjs`, and `test-first-booking-discount.mjs` (re-run once configurable `vouchers` module is added).

- [ ] **QA & Release — ** [Pending]
  - Requirement/Description: Payment and notification regression
  - Acceptance criteria: Test Airwallex payment lifecycle, email confirmations and push notifications end to end.
  - Priority: Critical
  - Status note: Server-side payment & webhook HMAC unit tests passing (5/5); full live Airwallex HPP, email, and push E2E regression blocked on external credentials/setup.
