export type Role = 'admin' | 'accountant' | 'counter';

export interface Profile {
  id: string;
  email: string;
  name: string;
  role: Role;
  is_super: boolean;
  branches: string[];
}

export interface UserRow {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  is_super: boolean;
  last_login_at: string | null;
}

export interface Branch {
  id: string;
  name: string;
  active: boolean;
}

export interface UserBranch {
  user_id: string;
  branch_id: string;
}
