// Re-export shared path utilities for the renderer (no duplicate logic).
export {
  normalizeRelativePath,
  noteNameKey,
  parseNoteTarget,
  basenameWithoutExt,
  dirnameRelative,
  noteTitleFromName,
  sanitizeLinkPath,
  sanitizeLinkTarget,
  sanitizeNoteName,
  stripLinkFragment,
  buildNewNotePath,
} from '../../shared/paths';