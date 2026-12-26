#!/usr/bin/env node
// Befehle im Container.
import { befehl } from '../kern/server/befehl.js'
import { fach } from './fach.js'

await befehl(fach)
