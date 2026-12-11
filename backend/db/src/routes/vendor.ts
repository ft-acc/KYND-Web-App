// vendor router. Route handlers live in ./vendor/* and register on
// this single Router instance, so the mounted paths and registration order
// (literal paths before /:id) are exactly as before.
import { Router } from 'express';
import { register as registerAssignment } from './vendor/assignment';
import { register as registerProfile } from './vendor/profile';
import { register as registerHome } from './vendor/home';
import { register as registerMoney } from './vendor/money';
import { register as registerJobs } from './vendor/jobs';
import { register as registerTeam } from './vendor/team';
import { register as registerInvoices } from './vendor/invoices';
import { register as registerPayouts } from './vendor/payouts';
import { register as registerServices } from './vendor/services';
import { register as registerOnboarding } from './vendor/onboarding';

const router = Router();

registerAssignment(router);
registerProfile(router);
registerHome(router);
registerMoney(router);
registerJobs(router);
registerTeam(router);
registerInvoices(router);
registerPayouts(router);
registerServices(router);
registerOnboarding(router);

export default router;
