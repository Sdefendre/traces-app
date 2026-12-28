// Re-export shared path utilities for the renderer (no duplicate logic).
export {
  normalizeRelativePath,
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