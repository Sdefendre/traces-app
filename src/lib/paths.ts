// Re-export shared path utilities for the renderer (no duplicate logic).
export {
  normalizeRelativePath,
  parseNoteTarget,
  basenameWithoutExt,
  dirnameRelative,
  noteTitleFromName,
  sanitizeNoteName,
  stripLinkFragment,
  buildNewNotePath,
} from '../../shared/paths';