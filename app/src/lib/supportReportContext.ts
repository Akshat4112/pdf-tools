import { createContext } from 'react'

/** Only the implemented registry ID is supplied by ToolEntry. Never pass a file or job object. */
export const SupportReportToolContext = createContext<string | null>(null)
