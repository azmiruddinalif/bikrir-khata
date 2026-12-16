'use client';

import { useEffect, useState } from 'react';
import { watchAuth } from './store';
import type { AppUser } from './types';

/** undefined = still checking, null = signed out */
export function useAuth() {
  const [user, setUser] = useState<AppUser | null | undefined>(undefined);
  useEffect(() => watchAuth(setUser), []);
  return user;
}
