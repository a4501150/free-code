import type { Command } from '../../commands.js'
import * as doctorImpl from './doctor.js'

const doctor: Command = {
  name: 'doctor',
  description: 'Diagnose and verify your Free Code installation and settings',
  type: 'local-jsx',
  call: (...args) => Reflect.apply(doctorImpl.call, undefined, args),
}

export default doctor
