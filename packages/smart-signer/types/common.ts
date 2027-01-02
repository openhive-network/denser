export enum LoginType {
    hbauth = 'hbauth',
    keychain = 'keychain',
    peakvault = 'peakvault',
    metamask = 'metamask',
    google = 'google',
    hiveauth = 'hiveauth',
    wif = 'wif',
    passkey = 'passkey',
}

export enum KeyType {
    posting = 'posting',
    active = 'active'
}

export enum StorageType {
    localStorage = 'localStorage',
    sessionStorage = 'sessionStorage',
    memoryStorage = 'memoryStorage',
}

export type User = {
    isLoggedIn: boolean
    username: string
    avatarUrl: string
    loginType: LoginType;
    keyType: KeyType;
    authenticateOnBackend: boolean;
    chatAuthToken: string;
    oauthConsent: { [key: string]: boolean } // `key` is oauth client_id
    strict: boolean;
    /** The public key the sign-in was signed with, when known; never a private key */
    signInPublicKey?: string;
    /** Whether the sign-in was signed with the key of an account this one's authority is granted to, with no key of its own */
    grantedSignIn?: boolean;
}

export interface OAuthState {
    clientId: string;
    redirectUri: string;
    scope?: string;
    state?: string;
}

/** A Google refresh token a code exchange of this session got for `account`, known by its hash alone */
export interface GoogleDriveTokenBinding {
    account: string;
    tokenHash: string;
}

export interface IronSessionData {
    user?: User;
    /** Every account signed in during this session, `user` among them */
    accounts?: User[];
    /** The refresh tokens the session may refresh, one per account, the latest last */
    googleDriveTokens?: GoogleDriveTokenBinding[];
    oauthState?: OAuthState;
}

export interface SiteConfigItem {
    value: any;
    description: string;
    userEditable: boolean;
}

export interface SiteConfig {
    appName: SiteConfigItem;
    apiEndpoint: SiteConfigItem;
}
