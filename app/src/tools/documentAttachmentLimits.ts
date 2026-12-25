/** Narrow initial attachment scope, below the general PDF workspace limit. */
export const ATTACHMENT_LIMITS={ sourceBytes:5*1024*1024,pages:100,entries:50,textBytes:256*1024,timeoutMs:10000 } as const
