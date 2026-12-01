package com.besuge.api.controller;

import com.besuge.api.model.FollowEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.FollowRepository;
import com.besuge.api.repository.UserRepository;
import com.besuge.api.service.CollegeConnectService;
import com.besuge.api.util.CollegeUtil;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/users")
public class UserController {

    private final UserRepository userRepository;
    private final FollowRepository followRepository;
    private final CollegeConnectService collegeConnectService;

    public UserController(
        UserRepository userRepository,
        FollowRepository followRepository,
        CollegeConnectService collegeConnectService
    ) {
        this.userRepository = userRepository;
        this.followRepository = followRepository;
        this.collegeConnectService = collegeConnectService;
    }

    public record UpdateProfileRequest(
        @Size(min = 1, max = 64) String displayName,
        @Size(max = 280) String bio,
        @Size(max = 80) String department,
        @Size(max = 12) String gradYear,
        @Size(min = 2, max = 120) String collegeName,
        @Size(max = 1024) String avatarUrl
    ) {}

    @PutMapping("/me")
    @Transactional
    public ResponseEntity<?> updateMyProfile(
        @Valid @RequestBody UpdateProfileRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        if (currentUser == null) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("error", "Unauthorized"));
        }
        UserEntity user = userRepository.findById(currentUser.getId()).orElseThrow();
        if (req.displayName() != null && !req.displayName().trim().isEmpty()) {
            user.setDisplayName(req.displayName().trim());
        }
        if (req.bio() != null) {
            user.setBio(req.bio().trim());
        }
        if (req.department() != null) {
            user.setDepartment(req.department().trim());
        }
        if (req.gradYear() != null) {
            user.setGradYear(req.gradYear().trim());
        }
        if (req.collegeName() != null && req.collegeName().trim().length() >= 2) {
            user.setCollegeName(CollegeUtil.canonicalCollegeDisplay(req.collegeName()));
        }
        if (req.avatarUrl() != null) {
            user.setAvatarUrl(req.avatarUrl().trim());
        }
        UserEntity saved = userRepository.save(user);
        saved = collegeConnectService.syncCollegeConnectionsAndGroups(saved);
        return ResponseEntity.ok(AuthController.toUserDto(saved));
    }

    @GetMapping
    @Transactional(readOnly = true)
    public List<Map<String, Object>> listPublicUsers(@AuthenticationPrincipal UserEntity currentUser) {
        return userRepository.findByIsPublicTrueOrderByCreatedAtDesc()
            .stream()
            .filter(u -> currentUser == null || CollegeUtil.areSameCollege(currentUser.getCollegeName(), u.getCollegeName()))
            .map(AuthController::toUserDto)
            .toList();
    }

    @PostMapping("/connect-college")
    @Transactional
    public List<Map<String, Object>> connectCollege(@AuthenticationPrincipal UserEntity currentUser) {
        UserEntity synced = collegeConnectService.syncCollegeConnectionsAndGroups(currentUser);
        return userRepository.findByIsPublicTrueOrderByCreatedAtDesc()
            .stream()
            .filter(u -> CollegeUtil.areSameCollege(synced.getCollegeName(), u.getCollegeName()))
            .map(AuthController::toUserDto)
            .toList();
    }

    @GetMapping("/{id}")
    @Transactional(readOnly = true)
    public ResponseEntity<?> getUser(@PathVariable Long id) {
        return userRepository.findById(id)
            .<ResponseEntity<?>>map(u -> ResponseEntity.ok(AuthController.toUserDto(u)))
            .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "User not found.")));
    }

    @GetMapping("/{id}/followers")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> getFollowers(@PathVariable Long id) {
        return followRepository.findByTargetId(id)
            .stream()
            .map(f -> AuthController.toUserDto(f.getFollower()))
            .toList();
    }

    @GetMapping("/{id}/following")
    @Transactional(readOnly = true)
    public List<Map<String, Object>> getFollowing(@PathVariable Long id) {
        return followRepository.findByFollowerId(id)
            .stream()
            .map(f -> AuthController.toUserDto(f.getTarget()))
            .toList();
    }

    @PostMapping("/{targetId}/follow")
    @Transactional
    public ResponseEntity<?> toggleFollow(
        @PathVariable Long targetId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        if (currentUser.getId().equals(targetId)) {
            return ResponseEntity.badRequest().body(Map.of("error", "You cannot follow yourself."));
        }
        UserEntity follower = userRepository.findById(currentUser.getId()).orElseThrow();
        UserEntity target = userRepository.findById(targetId).orElse(null);
        if (target == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "User not found."));
        }

        FollowEntity existing = followRepository
            .findByFollowerIdAndTargetId(follower.getId(), target.getId())
            .orElse(null);

        boolean following;
        if (existing != null) {
            followRepository.delete(existing);
            follower.setFollowingCount(Math.max(0, follower.getFollowingCount() - 1));
            target.setFollowersCount(Math.max(0, target.getFollowersCount() - 1));
            following = false;
        } else {
            FollowEntity edge = new FollowEntity();
            edge.setFollower(follower);
            edge.setTarget(target);
            followRepository.save(edge);
            follower.setFollowingCount(follower.getFollowingCount() + 1);
            target.setFollowersCount(target.getFollowersCount() + 1);
            following = true;
        }

        userRepository.save(follower);
        userRepository.save(target);
        return ResponseEntity.ok(Map.of(
            "following", following,
            "followersCount", target.getFollowersCount(),
            "followingCount", follower.getFollowingCount()
        ));
    }
}
