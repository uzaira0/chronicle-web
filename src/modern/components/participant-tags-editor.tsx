import { LoaderCircle, Plus, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTranslator } from '@/i18n';
import { getErrorMessage } from '@/lib/errors';
import { useConfirmLeave, useEditorDismissal } from '@/lib/use-confirm-leave';
import { isConditionalWriteFailure } from '@/state/settings-revision';
import {
  type Participant,
  useLoadParticipantAnnotationsMutation,
  useUpdateParticipantAnnotationsMutation,
} from '@/state/study-operations-api';

type ParticipantTagsEditorProps = {
  onClose: () => void;
  participant: Participant;
  studyId: string;
};

/** The participant's tags, saved with the participant's annotations revision. Dated notes are in StudyTeamNotesDialog. */
export function ParticipantTagsEditor({ onClose, participant, studyId }: ParticipantTagsEditorProps) {
  const [loadSnapshot, { isLoading: isLoadingSnapshot }] = useLoadParticipantAnnotationsMutation();
  const [revision, setRevision] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const [updateAnnotations, { isLoading }] = useUpdateParticipantAnnotationsMutation();
  const [tags, setTags] = useState<string[]>([...participant.participantTags]);
  const [newTag, setNewTag] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [edited, setEdited] = useState(false);
  useConfirmLeave(edited || newTag.trim() !== '');
  const dismiss = useEditorDismissal(isLoading, onClose);
  const initializedParticipant = useRef<string | null>(null);
  const { t } = useTranslator();

  const reload = useCallback(async () => {
    setRevision(undefined);
    setError(null);
    try {
      const snapshot = await loadSnapshot({ studyId, participantId: participant.participantId }).unwrap();
      setTags(snapshot.data.participantTags ?? []);
      setRevision(snapshot.revision);
      setConflict(false);
      setEdited(false);
      setNewTag('');
    } catch (err) {
      setError(getErrorMessage(err, t('tags_editor.load_failed')));
    }
  }, [loadSnapshot, participant.participantId, studyId, t]);
  useEffect(() => {
    const target = JSON.stringify([studyId, participant.participantId]);
    if (initializedParticipant.current === target) return;
    initializedParticipant.current = target;
    void reload();
  }, [reload, participant.participantId, studyId]);

  const addTag = () => {
    const tag = newTag.trim();
    if (tag && !tags.includes(tag)) {
      setTags((prev) => [...prev, tag]);
      setEdited(true);
    }
    setNewTag('');
  };

  const removeTag = (tag: string) => {
    setTags((prev) => prev.filter((t) => t !== tag));
    setEdited(true);
  };

  const handleSave = async () => {
    if (!revision || conflict) return;
    setError(null);
    try {
      await updateAnnotations({
        annotations: {
          participantTags: newTag.trim() && !tags.includes(newTag.trim()) ? [...tags, newTag.trim()] : tags,
        },
        ifMatch: revision,
        participantId: participant.participantId,
        studyId,
      }).unwrap();
      onClose();
    } catch (err) {
      if (isConditionalWriteFailure(err)) setConflict(true);
      setError(getErrorMessage(err, t('tags_editor.save_failed')));
    }
  };

  const handleTagKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault();
      addTag();
    }
  };

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      open
    >
      <DialogContent className="w-11/12 max-w-lg">
        <DialogTitle>{t('tags_editor.title')}</DialogTitle>
        <DialogDescription>{t('tags_editor.description', { id: participant.participantId })}</DialogDescription>

        <div className="mt-4 space-y-4">
          <fieldset className="min-w-0 space-y-4" disabled={isLoading || !revision || isLoadingSnapshot}>
            <div className="space-y-2">
              <Label htmlFor="participant-tags">{t('tags_editor.tags')}</Label>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {tags.map((tag) => (
                    <Badge key={tag} variant="muted">
                      {tag}
                      <button
                        aria-label={t('tags_editor.remove_tag', { tag })}
                        className="ml-1.5 rounded-full hover:text-foreground"
                        onClick={() => removeTag(tag)}
                        type="button"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Input
                  id="participant-tags"
                  name="participant-tags"
                  onChange={(e) => setNewTag(e.target.value)}
                  onKeyDown={handleTagKeyDown}
                  placeholder={t('tags_editor.tag_placeholder')}
                  value={newTag}
                />
                <Button
                  aria-label={t('tags_editor.add_tag')}
                  disabled={!newTag.trim()}
                  onClick={addTag}
                  size="icon"
                  type="button"
                  variant="outline"
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </fieldset>

          {error && (
            <p className="text-sm text-destructive" role="alert">
              {conflict ? t('writes.conflict') : error}
            </p>
          )}
          {error && (
            <Button onClick={() => void reload()} variant="outline">
              {t('writes.reload_discard')}
            </Button>
          )}

          <div className="flex justify-end gap-3 border-t border-border pt-4">
            <Button disabled={isLoading} onClick={dismiss} variant="ghost">
              {t('common.cancel')}
            </Button>
            <Button
              disabled={isLoading || !revision || conflict}
              onClick={() => {
                void handleSave();
              }}
            >
              {isLoading && <LoaderCircle className="mr-1.5 h-4 w-4 animate-spin" />}
              {t('tags_editor.save')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
