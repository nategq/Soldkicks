'use client';

import {createContext} from 'react';

export const CheckoutAvailability=createContext({variants:false,variantTestCheckout:false,official:false,ordinary:false,ordinaryOregonPilot:false,independent:false,storefrontSettlement:false});
export const CheckoutAvailabilityProvider=CheckoutAvailability.Provider;
