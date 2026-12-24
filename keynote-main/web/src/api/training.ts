// Training mode only: the server allows these only when it runs with TRAINING_MODE=true
// (local and staging), never for the real event (guide A5, A8).
import { post } from './client';

export const fillDemoActivity = (uptoMin: number) => post('/training/simulate', { uptoMin });

// Founder only, with the password.
export const resetSampleData = (password: string) => post('/training/reset', { password });
