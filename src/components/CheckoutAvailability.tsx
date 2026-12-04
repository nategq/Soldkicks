'use client';

import {createContext} from 'react';

export const CheckoutAvailability=createContext({official:false,independent:false});
export const CheckoutAvailabilityProvider=CheckoutAvailability.Provider;
