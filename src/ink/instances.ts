// Store all Ink instances so that consecutive render() calls use the same
// instance and don't create a new one. This map has to be stored in a
// separate file, because the creation and unmount paths are separate modules.

import type Ink from './ink.js'

const instances = new Map<NodeJS.WriteStream, Ink>()
export default instances
