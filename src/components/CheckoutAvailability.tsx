'use client';

import {createContext} from 'react';

export const CheckoutAvailability=createContext({official:false,independent:false,storefrontSettlement:false});
export const CheckoutAvailabilityProvider=CheckoutAvailability.Provider;
