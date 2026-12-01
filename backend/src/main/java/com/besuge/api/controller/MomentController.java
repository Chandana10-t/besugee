package com.besuge.api.controller;

import com.besuge.api.model.MomentEntity;
import com.besuge.api.model.MomentReactionEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.MomentReactionRepository;
import com.besuge.api.repository.MomentRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/moments")
public class MomentController {

    private final MomentRepository momentRepository;
    private final MomentReactionRepository reactionRepository;

    public MomentController(
        MomentRepository momentRepository,
        MomentReactionRepository reactionRepository
    ) {
        this.momentRepository = momentRepository;
        this.reactionRepository = reactionRepository;
    }

    public record CreateMomentRequest(
        @NotBlank @Size(max = 140) String title,
        @Size(max = 600) String story,
        @NotBlank @Size(max = 40) String mood,
        @NotBlank @Size(max = 24) String memoryDate,
        @NotBlank @Size(max = 2048) String mediaUrl,
        String mediaType
    ) {}

    public record ReactRequest(@NotBlank @Size(max = 16) String emoji) {}

    @GetMapping
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listMoments(@AuthenticationPrincipal UserEntity currentUser) {
        Long uid = currentUser != null ? currentUser.getId() : null;
        return momentRepository.findByVisibilityOrderByCreatedAtDesc("public")
            .stream()
            .map(m -> toMomentDto(m, uid))
            .toList();
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> createMoment(
        @Valid @RequestBody CreateMomentRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        MomentEntity moment = new MomentEntity();
        moment.setAuthor(currentUser);
        moment.setTitle(req.title().trim());
        moment.setStory(req.story() != null ? req.story().trim() : "");
        moment.setMood(req.mood().trim());
        moment.setMemoryDate(req.memoryDate().trim());
        moment.setMediaUrl(req.mediaUrl().trim());
        moment.setMediaType("video".equalsIgnoreCase(req.mediaType()) ? "video" : "image");
        MomentEntity saved = momentRepository.save(moment);
        return ResponseEntity.status(HttpStatus.CREATED).body(toMomentDto(saved, currentUser.getId()));
    }

    @PostMapping("/{momentId}/react")
    @Transactional
    public ResponseEntity<?> toggleReaction(
        @PathVariable Long momentId,
        @Valid @RequestBody ReactRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        MomentEntity moment = momentRepository.findById(momentId).orElse(null);
        if (moment == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Moment not found."));
        }

        MomentReactionEntity existing = reactionRepository
            .findByMomentIdAndUserId(momentId, currentUser.getId())
            .orElse(null);

        String emoji = req.emoji().trim();
        String resultEmoji;
        if (existing != null && existing.getEmoji().equals(emoji)) {
            reactionRepository.delete(existing);
            resultEmoji = null;
        } else if (existing != null) {
            existing.setEmoji(emoji);
            reactionRepository.save(existing);
            resultEmoji = emoji;
        } else {
            MomentReactionEntity reaction = new MomentReactionEntity();
            reaction.setMoment(moment);
            reaction.setUser(currentUser);
            reaction.setEmoji(emoji);
            reactionRepository.save(reaction);
            resultEmoji = emoji;
        }

        int total = reactionRepository.findByMomentId(momentId).size();
        moment.setReactionsCount(total);
        momentRepository.save(moment);

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("emoji", resultEmoji);
        body.put("reactionsCount", total);
        return ResponseEntity.ok(body);
    }

    @DeleteMapping("/{momentId}")
    @Transactional
    public ResponseEntity<?> deleteMoment(
        @PathVariable Long momentId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        MomentEntity moment = momentRepository.findById(momentId).orElse(null);
        if (moment == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Moment not found."));
        }
        if (!moment.getAuthor().getId().equals(currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Only the moment author can delete it."));
        }
        momentRepository.delete(moment);
        return ResponseEntity.ok(Map.of("deleted", true));
    }

    private Map<String, Object> toMomentDto(MomentEntity m, Long currentUserId) {
        Map<String, Integer> counts = new LinkedHashMap<>();
        String myReaction = null;
        for (MomentReactionEntity r : reactionRepository.findByMomentId(m.getId())) {
            counts.merge(r.getEmoji(), 1, Integer::sum);
            if (currentUserId != null && r.getUser().getId().equals(currentUserId)) {
                myReaction = r.getEmoji();
            }
        }
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", m.getId());
        dto.put("authorId", m.getAuthor().getId());
        dto.put("authorName", m.getAuthor().getDisplayName());
        dto.put("authorUsername", m.getAuthor().getUsername());
        dto.put("authorAvatar", m.getAuthor().getAvatarUrl());
        dto.put("authorCollege", m.getAuthor().getCollegeName());
        dto.put("title", m.getTitle());
        dto.put("story", m.getStory());
        dto.put("mood", m.getMood());
        dto.put("memoryDate", m.getMemoryDate());
        dto.put("mediaUrl", m.getMediaUrl());
        dto.put("mediaType", m.getMediaType());
        dto.put("reactions", counts);
        dto.put("reactionsCount", m.getReactionsCount());
        dto.put("myReaction", myReaction);
        dto.put("createdAt", m.getCreatedAt());
        return dto;
    }
}
