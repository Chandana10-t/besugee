package com.besuge.api.controller;

import com.besuge.api.model.PostCommentEntity;
import com.besuge.api.model.PostEntity;
import com.besuge.api.model.PostLikeEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.PostCommentRepository;
import com.besuge.api.repository.PostLikeRepository;
import com.besuge.api.repository.PostRepository;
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
@RequestMapping("/api/v1/posts")
public class PostController {

    private final PostRepository postRepository;
    private final PostLikeRepository postLikeRepository;
    private final PostCommentRepository postCommentRepository;

    public PostController(
        PostRepository postRepository,
        PostLikeRepository postLikeRepository,
        PostCommentRepository postCommentRepository
    ) {
        this.postRepository = postRepository;
        this.postLikeRepository = postLikeRepository;
        this.postCommentRepository = postCommentRepository;
    }

    public record CreatePostRequest(
        @NotBlank @Size(max = 2048) String mediaUrl,
        String mediaType,
        @Size(max = 1000) String caption
    ) {}

    public record CreateCommentRequest(
        @NotBlank @Size(min = 1, max = 500) String text
    ) {}

    @GetMapping
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listPosts(@AuthenticationPrincipal UserEntity currentUser) {
        return postRepository.findByVisibilityOrderByCreatedAtDesc("public")
            .stream()
            .map(p -> toPostDto(p, postLikeRepository.existsByPostIdAndUserId(p.getId(), currentUser.getId())))
            .toList();
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> createPost(
        @Valid @RequestBody CreatePostRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        PostEntity post = new PostEntity();
        post.setAuthor(currentUser);
        post.setMediaUrl(req.mediaUrl().trim());
        post.setMediaType("video".equalsIgnoreCase(req.mediaType()) ? "video" : "image");
        post.setCaption(req.caption() != null ? req.caption().trim() : "");
        PostEntity saved = postRepository.save(post);
        return ResponseEntity.status(HttpStatus.CREATED).body(toPostDto(saved, false));
    }

    @PostMapping("/{postId}/like")
    @Transactional
    public ResponseEntity<?> toggleLike(
        @PathVariable Long postId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        PostEntity post = postRepository.findById(postId).orElse(null);
        if (post == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Post not found."));
        }

        PostLikeEntity existing = postLikeRepository
            .findByPostIdAndUserId(postId, currentUser.getId())
            .orElse(null);

        boolean liked;
        if (existing != null) {
            postLikeRepository.delete(existing);
            post.setLikesCount(Math.max(0, post.getLikesCount() - 1));
            liked = false;
        } else {
            PostLikeEntity like = new PostLikeEntity();
            like.setPost(post);
            like.setUser(currentUser);
            postLikeRepository.save(like);
            post.setLikesCount(post.getLikesCount() + 1);
            liked = true;
        }

        postRepository.save(post);
        return ResponseEntity.ok(Map.of("liked", liked, "likesCount", post.getLikesCount()));
    }

    @GetMapping("/{postId}/comments")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listComments(@PathVariable Long postId) {
        return postCommentRepository.findByPostIdOrderByCreatedAtAsc(postId)
            .stream()
            .map(this::toCommentDto)
            .toList();
    }

    @PostMapping("/{postId}/comments")
    @Transactional
    public ResponseEntity<?> addComment(
        @PathVariable Long postId,
        @Valid @RequestBody CreateCommentRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        PostEntity post = postRepository.findById(postId).orElse(null);
        if (post == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Post not found."));
        }

        PostCommentEntity comment = new PostCommentEntity();
        comment.setPost(post);
        comment.setAuthor(currentUser);
        comment.setText(req.text().trim());
        PostCommentEntity saved = postCommentRepository.save(comment);

        post.setCommentsCount(post.getCommentsCount() + 1);
        postRepository.save(post);
        return ResponseEntity.status(HttpStatus.CREATED).body(toCommentDto(saved));
    }

    @DeleteMapping("/{postId}")
    @Transactional
    public ResponseEntity<?> deletePost(
        @PathVariable Long postId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        PostEntity post = postRepository.findById(postId).orElse(null);
        if (post == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Post not found."));
        }
        if (!post.getAuthor().getId().equals(currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Only the post author can delete it."));
        }
        postRepository.delete(post);
        return ResponseEntity.ok(Map.of("deleted", true));
    }

    private Map<String, Object> toPostDto(PostEntity p, boolean likedByMe) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", p.getId());
        dto.put("authorId", p.getAuthor().getId());
        dto.put("authorName", p.getAuthor().getDisplayName());
        dto.put("authorUsername", p.getAuthor().getUsername());
        dto.put("authorAvatar", p.getAuthor().getAvatarUrl());
        dto.put("authorCollege", p.getAuthor().getCollegeName());
        dto.put("mediaUrl", p.getMediaUrl());
        dto.put("mediaType", p.getMediaType());
        dto.put("caption", p.getCaption());
        dto.put("likesCount", p.getLikesCount());
        dto.put("commentsCount", p.getCommentsCount());
        dto.put("likedByMe", likedByMe);
        dto.put("createdAt", p.getCreatedAt());
        return dto;
    }

    private Map<String, Object> toCommentDto(PostCommentEntity c) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", c.getId());
        dto.put("authorId", c.getAuthor().getId());
        dto.put("authorName", c.getAuthor().getDisplayName());
        dto.put("authorUsername", c.getAuthor().getUsername());
        dto.put("authorAvatar", c.getAuthor().getAvatarUrl());
        dto.put("text", c.getText());
        dto.put("createdAt", c.getCreatedAt());
        return dto;
    }
}
