export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: 'fan' | 'admin';
}
export interface Session {
  token: string;
  user: PublicUser;
}
export interface Fixture {
  id: string;
  home: string;
  away: string;
  venue: string;
  oversPerSide: number;
}
