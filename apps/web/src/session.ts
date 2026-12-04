import { createContext, useContext } from 'react';

/** Lets a failed load offer "sign in again" without every page being passed the callback. */
export const SignOutContext = createContext<() => void>(() => undefined);
export const useSignOut = () => useContext(SignOutContext);
