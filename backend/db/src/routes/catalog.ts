// catalog router. Route handlers live in ./catalog/* and register on
// this single Router instance, so the mounted paths and registration order
// (literal paths before /:id) are exactly as before.
import { Router } from 'express';
import { register as registerCategories } from './catalog/categories';
import { register as registerSubcategories } from './catalog/subcategories';
import { register as registerServices } from './catalog/services';

const router = Router();

registerCategories(router);
registerSubcategories(router);
registerServices(router);

export default router;
