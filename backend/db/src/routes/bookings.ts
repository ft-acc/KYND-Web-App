// bookings router. Route handlers live in ./bookings/* and register on
// this single Router instance, so the mounted paths and registration order
// (literal paths before /:id) are exactly as before.
import { Router } from 'express';
import { register as registerQuotes } from './bookings/quotes';
import { register as registerCore } from './bookings/core';
import { register as registerUpdates } from './bookings/updates';

const router = Router();

registerQuotes(router);
registerCore(router);
registerUpdates(router);

export default router;
