export interface UserPreferences {
  activities: string[];
  seasons: string[];
  conditions: string[];
  tripDuration: string[];
  collectionGroups: string[];
  experienceLevel: 'beginner' | 'occasional' | 'regular' | 'experienced' | null;
}

export interface UserPublic {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  preferences: UserPreferences | null;
  onboardingStatus: 'pending' | 'completed' | 'skipped';
  createdAt: string;
}

export interface UserRecord extends UserPublic {
  passwordHash: string | null;
  googleId: string | null;
  tokenVersion: number;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  expiresAt: string;
}
