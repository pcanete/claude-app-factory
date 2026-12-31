export type PermissionAction = "list" | "read" | "create" | "update" | "delete";

export type ExternalIdentity = {
  subject: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
};

export type RuntimeUser = {
  id: string;
  authSubject: string;
  email: string;
  displayName: string;
  /** El rol en el espacio en el que está ahora, no uno de la persona. */
  roleKey: string;
  spaceId: string;
  spaceName: string;
  spaceSlug: string;
  /** Titular del espacio: da y saca permisos, y nadie lo puede sacar. */
  owner: boolean;
};

export type ProductionAuthAdapter = {
  currentSubject(): Promise<string | null>;
  provisioningIdentity(subject: string): Promise<ExternalIdentity | null>;
  signInPath: string;
};
