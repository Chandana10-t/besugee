package com.besuge.api.repository;

import com.besuge.api.model.FollowEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface FollowRepository extends JpaRepository<FollowEntity, Long> {
    Optional<FollowEntity> findByFollowerIdAndTargetId(Long followerId, Long targetId);
    boolean existsByFollowerIdAndTargetId(Long followerId, Long targetId);
    long countByFollowerId(Long followerId);
    long countByTargetId(Long targetId);
    List<FollowEntity> findByTargetId(Long targetId);
    List<FollowEntity> findByFollowerId(Long followerId);
}
