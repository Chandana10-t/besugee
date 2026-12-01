package com.besuge.api.controller;

import com.besuge.api.model.GroupEntity;
import com.besuge.api.model.GroupLeftMemberEntity;
import com.besuge.api.model.GroupMemberEntity;
import com.besuge.api.model.GroupMessageEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.GroupLeftMemberRepository;
import com.besuge.api.repository.GroupMemberRepository;
import com.besuge.api.repository.GroupMessageRepository;
import com.besuge.api.repository.GroupRepository;
import com.besuge.api.repository.UserRepository;
import com.besuge.api.service.CollegeConnectService;
import com.besuge.api.util.CollegeUtil;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/groups")
public class GroupController {

    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupMessageRepository groupMessageRepository;
    private final GroupLeftMemberRepository groupLeftMemberRepository;
    private final UserRepository userRepository;
    private final CollegeConnectService collegeConnectService;

    public GroupController(
        GroupRepository groupRepository,
        GroupMemberRepository groupMemberRepository,
        GroupMessageRepository groupMessageRepository,
        GroupLeftMemberRepository groupLeftMemberRepository,
        UserRepository userRepository,
        CollegeConnectService collegeConnectService
    ) {
        this.groupRepository = groupRepository;
        this.groupMemberRepository = groupMemberRepository;
        this.groupMessageRepository = groupMessageRepository;
        this.groupLeftMemberRepository = groupLeftMemberRepository;
        this.userRepository = userRepository;
        this.collegeConnectService = collegeConnectService;
    }

    public record CreateGroupRequest(
        @NotBlank @Size(min = 2, max = 80) String name,
        @Size(max = 240) String description,
        List<Long> memberIds,
        Boolean selectAllCollege
    ) {}

    public record UpdateGroupRequest(
        @NotBlank @Size(min = 2, max = 80) String name,
        @Size(max = 240) String description
    ) {}

    public record AddMembersRequest(
        List<Long> memberIds,
        List<String> identifiers,
        Boolean selectAllCollege
    ) {}

    public record SendGroupMessageRequest(
        @NotBlank @Size(min = 1, max = 1000) String text
    ) {}

    @GetMapping
    @Transactional
    public List<Map<String, Object>> listMyGroups(@AuthenticationPrincipal UserEntity currentUser) {
        collegeConnectService.syncCollegeConnectionsAndGroups(currentUser);
        return groupRepository.findGroupsForUser(currentUser.getId())
            .stream()
            .map(g -> toGroupDto(g, currentUser.getId()))
            .toList();
    }

    @PostMapping
    @Transactional
    public ResponseEntity<?> createGroup(
        @Valid @RequestBody CreateGroupRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        UserEntity creator = userRepository.findById(currentUser.getId()).orElseThrow();
        String college = CollegeUtil.canonicalCollegeDisplay(creator.getCollegeName());

        GroupEntity group = new GroupEntity();
        group.setName(req.name().trim());
        group.setDescription(req.description() != null ? req.description().trim() : "");
        group.setCollegeName(college);
        group.setCreatedBy(creator);
        group.setLastMessage("Group created");
        group.setLastSenderId(creator.getId());
        group.setLastSenderName(creator.getDisplayName());
        group.setMemberCount(1);
        GroupEntity savedGroup = groupRepository.save(group);

        GroupMemberEntity adminMember = new GroupMemberEntity();
        adminMember.setGroup(savedGroup);
        adminMember.setUser(creator);
        adminMember.setRole("admin");
        adminMember.setAddedBy(creator.getId());
        groupMemberRepository.save(adminMember);

        Set<Long> targetIds = new LinkedHashSet<>();
        if (Boolean.TRUE.equals(req.selectAllCollege())) {
            for (UserEntity u : userRepository.findByIsPublicTrueOrderByCreatedAtDesc()) {
                if (!u.getId().equals(creator.getId())
                    && CollegeUtil.areSameCollege(college, u.getCollegeName())) {
                    targetIds.add(u.getId());
                }
            }
        }
        if (req.memberIds() != null) {
            targetIds.addAll(req.memberIds());
        }

        int count = 1;
        for (Long peerId : targetIds) {
            if (count >= CollegeConnectService.MAX_GROUP_MEMBERS) break;
            if (peerId == null || peerId.equals(creator.getId())) continue;
            UserEntity peer = userRepository.findById(peerId).orElse(null);
            if (peer == null || !CollegeUtil.areSameCollege(college, peer.getCollegeName())) continue;
            if (groupMemberRepository.existsByGroupIdAndUserId(savedGroup.getId(), peer.getId())) continue;

            GroupMemberEntity gm = new GroupMemberEntity();
            gm.setGroup(savedGroup);
            gm.setUser(peer);
            gm.setRole("member");
            gm.setAddedBy(creator.getId());
            groupMemberRepository.save(gm);
            groupLeftMemberRepository.deleteByGroupIdAndUserId(savedGroup.getId(), peer.getId());
            count++;
        }

        GroupMessageEntity welcome = new GroupMessageEntity();
        welcome.setGroup(savedGroup);
        welcome.setSender(creator);
        welcome.setText(creator.getDisplayName() + " created \"" + savedGroup.getName() + "\"");
        groupMessageRepository.save(welcome);

        savedGroup.setMemberCount(count);
        savedGroup.setUpdatedAt(Instant.now());
        savedGroup = groupRepository.save(savedGroup);

        return ResponseEntity.status(HttpStatus.CREATED).body(toGroupDto(savedGroup, creator.getId()));
    }

    @GetMapping("/{groupId}/members")
    @Transactional(readOnly = true)
    public ResponseEntity<?> listMembers(
        @PathVariable Long groupId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "You are not a member of this group."));
        }
        List<Map<String, Object>> members = groupMemberRepository.findByGroupIdOrderByJoinedAtAsc(groupId)
            .stream()
            .map(this::toMemberDto)
            .toList();
        return ResponseEntity.ok(members);
    }

    @GetMapping("/{groupId}/messages")
    @Transactional(readOnly = true)
    public ResponseEntity<?> listMessages(
        @PathVariable Long groupId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "You are not a member of this group."));
        }
        List<Map<String, Object>> messages = groupMessageRepository.findByGroupIdOrderByCreatedAtAsc(groupId)
            .stream()
            .map(this::toGroupMessageDto)
            .toList();
        return ResponseEntity.ok(messages);
    }

    @PostMapping("/{groupId}/messages")
    @Transactional
    public ResponseEntity<?> sendMessage(
        @PathVariable Long groupId,
        @Valid @RequestBody SendGroupMessageRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        GroupEntity group = groupRepository.findById(groupId).orElse(null);
        if (group == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Group not found."));
        }
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "You are not a member of this group."));
        }

        GroupMessageEntity msg = new GroupMessageEntity();
        msg.setGroup(group);
        msg.setSender(currentUser);
        msg.setText(req.text().trim());
        GroupMessageEntity saved = groupMessageRepository.save(msg);

        group.setLastMessage(saved.getText());
        group.setLastSenderId(currentUser.getId());
        group.setLastSenderName(currentUser.getDisplayName());
        group.setUpdatedAt(Instant.now());
        groupRepository.save(group);

        return ResponseEntity.status(HttpStatus.CREATED).body(toGroupMessageDto(saved));
    }

    @PostMapping("/{groupId}/members")
    @Transactional
    public ResponseEntity<?> addMembers(
        @PathVariable Long groupId,
        @RequestBody AddMembersRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        GroupEntity group = groupRepository.findById(groupId).orElse(null);
        if (group == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Group not found."));
        }
        if (!groupMemberRepository.existsByGroupIdAndUserId(groupId, currentUser.getId())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Only group members can add classmates."));
        }

        int currentCount = (int) groupMemberRepository.countByGroupId(groupId);
        Set<Long> targetIds = new LinkedHashSet<>();
        if (Boolean.TRUE.equals(req.selectAllCollege())) {
            for (UserEntity u : userRepository.findByIsPublicTrueOrderByCreatedAtDesc()) {
                if (CollegeUtil.areSameCollege(group.getCollegeName(), u.getCollegeName())) {
                    targetIds.add(u.getId());
                }
            }
        }
        if (req.memberIds() != null) {
            targetIds.addAll(req.memberIds());
        }
        if (req.identifiers() != null && !req.identifiers().isEmpty()) {
            for (String rawIdent : req.identifiers()) {
                if (rawIdent == null) continue;
                String cleaned = rawIdent.trim().toLowerCase();
                if (cleaned.startsWith("@")) cleaned = cleaned.substring(1);
                if (cleaned.isEmpty()) continue;
                String needle = cleaned;
                userRepository.findByUsername(needle)
                    .or(() -> userRepository.findByEmail(needle))
                    .ifPresent(u -> {
                        if (CollegeUtil.areSameCollege(group.getCollegeName(), u.getCollegeName())) {
                            targetIds.add(u.getId());
                        }
                    });
            }
        }

        int added = 0;
        for (Long peerId : targetIds) {
            if (currentCount >= CollegeConnectService.MAX_GROUP_MEMBERS) break;
            if (peerId == null) continue;
            UserEntity peer = userRepository.findById(peerId).orElse(null);
            if (peer == null || !CollegeUtil.areSameCollege(group.getCollegeName(), peer.getCollegeName())) continue;
            if (groupMemberRepository.existsByGroupIdAndUserId(groupId, peer.getId())) continue;

            GroupMemberEntity gm = new GroupMemberEntity();
            gm.setGroup(group);
            gm.setUser(peer);
            gm.setRole("member");
            gm.setAddedBy(currentUser.getId());
            groupMemberRepository.save(gm);
            groupLeftMemberRepository.deleteByGroupIdAndUserId(groupId, peer.getId());
            currentCount++;
            added++;
        }

        group.setMemberCount(currentCount);
        group.setUpdatedAt(Instant.now());
        groupRepository.save(group);

        return ResponseEntity.ok(Map.of("added", added, "memberCount", currentCount));
    }

    @PatchMapping("/{groupId}")
    @Transactional
    public ResponseEntity<?> updateGroup(
        @PathVariable Long groupId,
        @Valid @RequestBody UpdateGroupRequest req,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        GroupEntity group = groupRepository.findById(groupId).orElse(null);
        if (group == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Group not found."));
        }
        GroupMemberEntity member = groupMemberRepository.findByGroupIdAndUserId(groupId, currentUser.getId()).orElse(null);
        if (member == null || !"admin".equals(member.getRole())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Only group admins can edit group details."));
        }
        group.setName(req.name().trim());
        if (req.description() != null) {
            group.setDescription(req.description().trim());
        }
        group.setUpdatedAt(Instant.now());
        GroupEntity saved = groupRepository.save(group);
        return ResponseEntity.ok(toGroupDto(saved, currentUser.getId()));
    }

    @PostMapping("/{groupId}/leave")
    @Transactional
    public ResponseEntity<?> leaveGroup(
        @PathVariable Long groupId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        GroupEntity group = groupRepository.findById(groupId).orElse(null);
        if (group == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Group not found."));
        }
        GroupMemberEntity member = groupMemberRepository.findByGroupIdAndUserId(groupId, currentUser.getId()).orElse(null);
        if (member == null) {
            return ResponseEntity.ok(Map.of("left", true));
        }

        boolean wasAdmin = "admin".equals(member.getRole());
        groupMemberRepository.delete(member);

        if (!groupLeftMemberRepository.existsByGroupIdAndUserId(groupId, currentUser.getId())) {
            GroupLeftMemberEntity left = new GroupLeftMemberEntity();
            left.setGroup(group);
            left.setUser(currentUser);
            groupLeftMemberRepository.save(left);
        }

        List<GroupMemberEntity> remaining = groupMemberRepository.findByGroupIdOrderByJoinedAtAsc(groupId);
        if (remaining.isEmpty()) {
            groupRepository.delete(group);
            return ResponseEntity.ok(Map.of("left", true, "deleted", true));
        }

        if (wasAdmin) {
            GroupMemberEntity nextAdmin = remaining.get(0);
            nextAdmin.setRole("admin");
            groupMemberRepository.save(nextAdmin);
        }

        group.setMemberCount(remaining.size());
        group.setUpdatedAt(Instant.now());
        groupRepository.save(group);
        return ResponseEntity.ok(Map.of("left", true, "deleted", false));
    }

    @DeleteMapping("/{groupId}")
    @Transactional
    public ResponseEntity<?> deleteGroup(
        @PathVariable Long groupId,
        @AuthenticationPrincipal UserEntity currentUser
    ) {
        GroupEntity group = groupRepository.findById(groupId).orElse(null);
        if (group == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Group not found."));
        }
        GroupMemberEntity member = groupMemberRepository.findByGroupIdAndUserId(groupId, currentUser.getId()).orElse(null);
        if (member == null || !"admin".equals(member.getRole())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("error", "Only group admins can delete this group."));
        }
        groupRepository.delete(group);
        return ResponseEntity.ok(Map.of("deleted", true));
    }

    private Map<String, Object> toGroupDto(GroupEntity g, Long currentUserId) {
        List<GroupMemberEntity> members = groupMemberRepository.findByGroupIdOrderByJoinedAtAsc(g.getId());
        List<Long> memberIds = members.stream().map(m -> m.getUser().getId()).toList();
        String myRole = members.stream()
            .filter(m -> m.getUser().getId().equals(currentUserId))
            .map(GroupMemberEntity::getRole)
            .findFirst()
            .orElse("member");

        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", g.getId());
        dto.put("name", g.getName());
        dto.put("description", g.getDescription());
        dto.put("collegeName", g.getCollegeName());
        dto.put("createdBy", g.getCreatedBy().getId());
        dto.put("memberIds", memberIds);
        dto.put("memberCount", memberIds.size());
        dto.put("myRole", myRole);
        dto.put("lastMessage", g.getLastMessage());
        dto.put("lastSenderId", g.getLastSenderId());
        dto.put("lastSenderName", g.getLastSenderName());
        dto.put("createdAt", g.getCreatedAt());
        dto.put("updatedAt", g.getUpdatedAt());
        return dto;
    }

    private Map<String, Object> toMemberDto(GroupMemberEntity gm) {
        UserEntity u = gm.getUser();
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", gm.getId());
        dto.put("groupId", gm.getGroup().getId());
        dto.put("userId", u.getId());
        dto.put("displayName", u.getDisplayName());
        dto.put("username", u.getUsername());
        dto.put("avatarUrl", u.getAvatarUrl() != null ? u.getAvatarUrl() : "");
        dto.put("collegeName", u.getCollegeName());
        dto.put("role", gm.getRole());
        dto.put("joinedAt", gm.getJoinedAt());
        return dto;
    }

    private Map<String, Object> toGroupMessageDto(GroupMessageEntity m) {
        Map<String, Object> dto = new LinkedHashMap<>();
        dto.put("id", m.getId());
        dto.put("groupId", m.getGroup().getId());
        dto.put("senderId", m.getSender().getId());
        dto.put("senderName", m.getSender().getDisplayName());
        dto.put("senderAvatar", m.getSender().getAvatarUrl() != null ? m.getSender().getAvatarUrl() : "");
        dto.put("text", m.getText());
        dto.put("createdAt", m.getCreatedAt());
        return dto;
    }
}
