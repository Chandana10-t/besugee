package com.besuge.api.repository;

import com.besuge.api.model.GroupLeftMemberEntity;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface GroupLeftMemberRepository extends JpaRepository<GroupLeftMemberEntity, Long> {
    boolean existsByGroupIdAndUserId(Long groupId, Long userId);
    Optional<GroupLeftMemberEntity> findByGroupIdAndUserId(Long groupId, Long userId);
    void deleteByGroupIdAndUserId(Long groupId, Long userId);
}
