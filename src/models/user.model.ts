export type UserStatus = 'offline' | 'online' | 'away';

export interface UserProfile {
  avatar: string | null;
  rank: number | null;
  /** HTML formatted */
  description: string | null;
  roles: string[];
  /** Profile page link */
  link: string | null;
}

export interface User {
  nick: string;
  /** Account name is the `uid` */
  account: string | null;
  displayName: string;
  /**
   * Lowercase of display-name (or `nick` if the former METADATA isn't set)
   */
  username: string;
  /** User ID */
  uid: string;
  status: UserStatus;
  awayReason: string;
  /** Hex color value */
  color: string;
  profile: UserProfile | null;
  isFetchingProfile: boolean;
}
