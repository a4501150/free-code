import type { Command } from '../../commands.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import * as doctorImpl from './doctor.js'

const doctor: Command = {
  name: 'doctor',
  description: 'Diagnose and verify your Claude Code installation and settings',
  isEnabled: () => !isEnvTruthy(process.env.DISABLE_DOCTOR_COMMAND),
  type: 'local-jsx',
  call: (...args) => Reflect.apply(doctorImpl.call, undefined, args),
}

export default doctor
