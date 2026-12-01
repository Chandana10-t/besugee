package com.besuge.api.controller;

import com.besuge.api.model.DirectMessageEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.DirectMessageRepository;
import com.besuge.api.repository.UserRepository;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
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
@RequestMapping("/api/v1/messages")
public class MessageController {

    private final DirectMessageRepository messageRepository;
    private final UserRepository userRepository;

    public MessageController(
        DirectMessageRepository messageRepository,
        UserRepository userRepository
    ) {
        this.messageRepository = messageRepository;
        this.userRepository = userRepository;
    }

    public record SendMessageRequest(
        @NotNull Long recipientId,
        @Size(max = 1000) String text,
        @Size(max = 2048) String mediaUrl
    ) {}

    private static String conversationKey(Long a, Long b) {
        long min = Math.min(a, b);
        long max = Math.max(a, b);
        return min + "_" + max;
    }

    @GetMapping("/conversations")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listConversations(@AuthenticationPrincipal UserEntity currentUser) {
        return messageRepository.findRecentForUser(currentUser.getId())
            .stream()
            .map(this::toMessageDto)
            .toList();
    }

    @GetMapping("/with/{peerId}")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listThread(
        @PathVariable Long peerId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        String key = conversationKey(currentUser.getId(), peerId);
        return messageRepository.findByConversationKeyOrderByCreatedAtAsc(key)
            .stream()
            .map(this::toMessageDto)
            .toList();
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> sendMessage(
        @Valid @RequestBody SendMessageRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        String cleanText = req.text() != null ? req.text().trim() : "";
        String cleanMedia = req.mediaUrl() != null ? req.mediaUrl().trim() : null;
        if (cleanText.isEmpty() && (cleanMedia == null || cleanMedia.isEmpty())) {
            return ResponseEntity.badRequest().body(Map.of("error", "Message text or mediaUrl is required."));
        }
        UserEntity recipient = userRepository.findById(req.recipientId()).orElse(null);
        if (recipient == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Recipient not found."));
        }

        DirectMessageEntity msg = new DirectMessageEntity();
        msg.setConversationKey(conversationKey(currentUser.getId(), recipient.getId()));
        msg.setSender(currentUser);
        msg.setRecipient(recipient);
        msg.setText(cleanText);
        msg.setMediaUrl(cleanMedia);
        DirectMessageEntity saved = messageRepository.save(msg);
        return ResponseEntity.status(HttpStatus.CREATED).body(toMessageDto(saved));
    }

    private Map<String, Object> toMessageDto(DirectMessageEntity m) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", m.getId());
        dto.put("conversationKey", m.getConversationKey());
        dto.put("senderId", m.getSender().getId());
        dto.put("recipientId", m.getRecipient().getId());
        dto.put("text", m.getText());
        dto.put("mediaUrl", m.getMediaUrl());
        dto.put("createdAt", m.getCreatedAt());
        return dto;
    }
}
