// auth router. Route handlers live in ./auth/* and register on
// this single Router instance, so the mounted paths and registration order
// (literal paths before /:id) are exactly as before.
import { Router } from 'express';
import { register as registerCustomer } from './auth/customer';
import { register as registerReferrals } from './auth/referrals';
import { register as registerPartners } from './auth/partners';
import { register as registerOauth } from './auth/oauth';
import { register as registerPasswords } from './auth/passwords';
import { register as registerProfile } from './auth/profile';

const router = Router();

registerCustomer(router);
registerReferrals(router);
registerPartners(router);
registerOauth(router);
registerPasswords(router);
registerProfile(router);

export default router;
