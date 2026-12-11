// assignment routes for the vendor router.
import { Router } from 'express';
import { handleBookingAssignment } from '../../lib/bookingAssignment';

export function register(router: Router) {
  router.get('/bookings/:id/assignment-options', handleBookingAssignment);

  router.put('/bookings/:id/assignment', handleBookingAssignment);
}
