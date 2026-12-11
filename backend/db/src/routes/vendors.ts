// vendors router. Route handlers live in ./vendors/* and register on
// this single Router instance, so the mounted paths and registration order
// (literal paths before /:id) are exactly as before.
import { Router } from 'express';
import { register as registerCore } from './vendors/core';
import { register as registerDashboard } from './vendors/dashboard';
import { register as registerPayouts } from './vendors/payouts';

const router = Router();

registerCore(router);
registerDashboard(router);
registerPayouts(router);

export default router;
