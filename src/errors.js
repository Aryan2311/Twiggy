import { z } from 'zod'

export const message = (e) =>
  e instanceof z.ZodError ? 'Check input fields and quantities.' : e.message
