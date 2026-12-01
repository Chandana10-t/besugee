package com.besuge.api.service;

import com.besuge.api.model.FollowEntity;
import com.besuge.api.model.GroupEntity;
import com.besuge.api.model.GroupMemberEntity;
import com.besuge.api.model.UserEntity;
import com.besuge.api.repository.FollowRepository;
import com.besuge.api.repository.GroupLeftMemberRepository;
import com.besuge.api.repository.GroupMemberRepository;
import com.besuge.api.repository.GroupRepository;
import com.besuge.api.repository.UserRepository;
import com.besuge.api.util.CollegeUtil;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CollegeConnectService {

    public static final int MAX_AUTO_COLLEGE_PEERS = 100;
    public static final int MAX_GROUP_MEMBERS = 100;

    private final UserRepository userRepository;
    private final FollowRepository followRepository;
    private final GroupRepository groupRepository;
    private final GroupMemberRepository groupMemberRepository;
    private final GroupLeftMemberRepository groupLeftMemberRepository;

    public CollegeConnectService(
        UserRepository userRepository,
        FollowRepository followRepository,
        GroupRepository groupRepository,
        GroupMemberRepository groupMemberRepository,
        GroupLeftMemberRepository groupLeftMemberRepository
    ) {
        this.userRepository = userRepository;
        this.followRepository = followRepository;
        this.groupRepository = groupRepository;
        this.groupMemberRepository = groupMemberRepository;
        this.groupLeftMemberRepository = groupLeftMemberRepository;
    }

    @Transactional
    public UserEntity syncCollegeConnectionsAndGroups(UserEntity currentUser) {
        if (currentUser == null || currentUser.getId() == null) {
            return currentUser;
        }
        UserEntity user = userRepository.findById(currentUser.getId()).orElse(currentUser);
        String myCollege = user.getCollegeName();
        if (CollegeUtil.normalizeCollegeKey(myCollege).isEmpty()) {
            return user;
        }

        // 1. Auto-connect same-college classmates (up to 100 peers) without follow prompts
        List<UserEntity> allPublic = userRepository.findByIsPublicTrueOrderByCreatedAtDesc();
        List<UserEntity> peers = new ArrayList<>();
        for (UserEntity candidate : allPublic) {
            if (!candidate.getId().equals(user.getId())
                && CollegeUtil.areSameCollege(myCollege, candidate.getCollegeName())) {
                peers.add(candidate);
                if (peers.size() >= MAX_AUTO_COLLEGE_PEERS) {
                    break;
                }
            }
        }

        for (UserEntity peer : peers) {
            boolean changed = false;
            if (!followRepository.existsByFollowerIdAndTargetId(user.getId(), peer.getId())) {
                FollowEntity forward = new FollowEntity();
                forward.setFollower(user);
                forward.setTarget(peer);
                followRepository.save(forward);
                changed = true;
            }
            if (!followRepository.existsByFollowerIdAndTargetId(peer.getId(), user.getId())) {
                FollowEntity reverse = new FollowEntity();
                reverse.setFollower(peer);
                reverse.setTarget(user);
                followRepository.save(reverse);
                changed = true;
            }
            if (changed) {
                peer.setFollowersCount((int) followRepository.countByTargetId(peer.getId()));
                peer.setFollowingCount((int) followRepository.countByFollowerId(peer.getId()));
                userRepository.save(peer);
            }
        }

        user.setFollowersCount((int) followRepository.countByTargetId(user.getId()));
        user.setFollowingCount((int) followRepository.countByFollowerId(user.getId()));
        user = userRepository.save(user);

        // 2. Auto-join all existing same-college groups directly without permission or acceptance
        List<GroupEntity> allGroups = groupRepository.findAllByOrderByUpdatedAtDesc();
        for (GroupEntity group : allGroups) {
            if (!CollegeUtil.areSameCollege(myCollege, group.getCollegeName())) {
                continue;
            }
            if (groupMemberRepository.existsByGroupIdAndUserId(group.getId(), user.getId())) {
                continue;
            }
            if (groupLeftMemberRepository.existsByGroupIdAndUserId(group.getId(), user.getId())) {
                continue;
            }
            long currentMembers = groupMemberRepository.countByGroupId(group.getId());
            if (currentMembers >= MAX_GROUP_MEMBERS) {
                continue;
            }

            GroupMemberEntity membership = new GroupMemberEntity();
            membership.setGroup(group);
            membership.setUser(user);
            membership.setRole("member");
            membership.setAddedBy(user.getId());
            groupMemberRepository.save(membership);

            group.setMemberCount((int) groupMemberRepository.countByGroupId(group.getId()));
            groupRepository.save(group);
        }

        return user;
    }
}
